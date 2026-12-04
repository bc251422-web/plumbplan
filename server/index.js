const express = require('express');
const path = require('path');
const db = require('./db');
const { osrmTable, osrmRoute } = require('./routing');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---------- validation helpers ----------

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['Pending', 'Confirmed', 'In Progress', 'Completed', 'Cancelled'];

function validateAppointment(body, isUpdate) {
  const errors = [];
  const b = { ...body };

  if (b.customer_name == null || String(b.customer_name).trim() === '') {
    if (!isUpdate) errors.push('Customer name is required');
  }
  if (b.phone == null || !/^[+\d][\d\s-]{6,15}$/.test(String(b.phone).trim())) {
    if (!isUpdate) errors.push('Phone number is required (7-16 digits)');
  }
  if (b.address == null || String(b.address).trim().length < 5) {
    if (!isUpdate) errors.push('Full address is required');
  }
  if (b.job_description == null || String(b.job_description).trim() === '') {
    if (!isUpdate) errors.push('Job description is required');
  }
  if (!isUpdate || b.date !== undefined) {
    if (!DATE_RE.test(String(b.date || ''))) errors.push('Date must be YYYY-MM-DD');
  }
  if (!isUpdate || b.start_time !== undefined) {
    if (!TIME_RE.test(String(b.start_time || ''))) errors.push('Start time must be HH:MM (24h)');
  }
  if (b.duration_minutes !== undefined) {
    const d = Number(b.duration_minutes);
    if (!Number.isInteger(d) || d < 15 || d > 600) errors.push('Duration must be 15-600 minutes');
  }
  if (b.status !== undefined && !STATUSES.includes(b.status)) {
    errors.push('Status must be one of: ' + STATUSES.join(', '));
  }
  return { errors, b };
}

function cleanAppointment(b) {
  const out = {};
  for (const k of ['customer_name', 'phone', 'address', 'area', 'job_description', 'date', 'start_time', 'status', 'notes']) {
    if (b[k] !== undefined) out[k] = b[k] == null ? null : String(b[k]).trim();
  }
  if (b.duration_minutes !== undefined) out.duration_minutes = Number(b.duration_minutes);
  for (const k of ['lat', 'lng']) {
    if (b[k] !== undefined && b[k] !== '' && b[k] !== null) {
      const v = Number(b[k]);
      if (!Number.isFinite(v)) throw new Error(`${k} must be a number`);
      out[k] = v;
    } else if (b[k] !== undefined) {
      out[k] = null;
    }
  }
  return out;
}

const rowToAppt = (r) => ({
  ...r,
  lat: r.lat == null ? null : Number(r.lat),
  lng: r.lng == null ? null : Number(r.lng),
  duration_minutes: Number(r.duration_minutes),
  id: Number(r.id),
  customer_id: r.customer_id == null ? null : Number(r.customer_id)
});

// ---------- customers ----------

app.get('/api/customers', (req, res) => {
  const q = (req.query.q || '').trim();
  const rows = q
    ? db.prepare(`SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? OR address LIKE ? ORDER BY name`).all(`%${q}%`, `%${q}%`, `%${q}%`)
    : db.prepare(`SELECT * FROM customers ORDER BY name`).all();
  res.json(rows.map(rowToAppt));
});

app.post('/api/customers', (req, res) => {
  const { name, phone, address } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Customer name is required' });
  if (!phone || !/^[+\d][\d\s-]{6,15}$/.test(String(phone).trim())) return res.status(400).json({ error: 'Valid phone number required' });
  if (!address || String(address).trim().length < 5) return res.status(400).json({ error: 'Address is required' });

  const existing = db.prepare(`SELECT * FROM customers WHERE phone = ?`).get(String(phone).trim());
  if (existing) return res.status(409).json({ error: 'A customer with this phone number already exists', customer: rowToAppt(existing) });

  const r = db.prepare(`INSERT INTO customers (name, phone, address, area, notes) VALUES (?,?,?,?,?)`)
    .run(String(name).trim(), String(phone).trim(), String(address).trim(), req.body.area?.trim() || null, req.body.notes?.trim() || null);
  res.status(201).json(rowToAppt(db.prepare(`SELECT * FROM customers WHERE id = ?`).get(Number(r.lastInsertRowid))));
});

// ---------- appointments ----------

app.get('/api/appointments', (req, res) => {
  let rows;
  if (req.query.date) {
    if (!DATE_RE.test(req.query.date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    rows = db.prepare(`SELECT * FROM appointments WHERE date = ? ORDER BY start_time`).all(req.query.date);
  } else if (req.query.status) {
    if (!STATUSES.includes(req.query.status)) return res.status(400).json({ error: 'invalid status' });
    rows = db.prepare(`SELECT * FROM appointments WHERE status = ? ORDER BY date, start_time`).all(req.query.status);
  } else {
    rows = db.prepare(`SELECT * FROM appointments ORDER BY date DESC, start_time`).all();
  }
  res.json(rows.map(rowToAppt));
});

app.get('/api/appointments/:id', (req, res) => {
  const row = db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Appointment not found' });
  res.json(rowToAppt(row));
});

app.post('/api/appointments', (req, res) => {
  const { errors, b } = validateAppointment(req.body || {}, false);
  if (errors.length) return res.status(400).json({ errors });

  let fields;
  try { fields = cleanAppointment(b); } catch (e) { return res.status(400).json({ errors: [e.message] }); }

  const customer = db.prepare(`SELECT * FROM customers WHERE phone = ?`).get(fields.phone);
  let customer_id = customer ? customer.id : null;
  if (!customer && fields.customer_name && fields.phone && fields.address) {
    const r = db.prepare(`INSERT INTO customers (name, phone, address, area) VALUES (?,?,?,?)`)
      .run(fields.customer_name, fields.phone, fields.address, fields.area);
    customer_id = Number(r.lastInsertRowid);
  } else if (customer && (fields.address || fields.area)) {
    db.prepare(`UPDATE customers SET address = COALESCE(?, address), area = COALESCE(?, area), updated_at = datetime('now') WHERE id = ?`)
      .run(fields.address, fields.area, customer.id);
  }

  const r = db.prepare(`
    INSERT INTO appointments (customer_id, customer_name, phone, address, area, lat, lng, job_description, date, start_time, duration_minutes, status, notes)
    VALUES (@customer_id, @customer_name, @phone, @address, @area, @lat, @lng, @job_description, @date, @start_time, @duration_minutes, @status, @notes)
  `).run({
    customer_id, customer_name: fields.customer_name, phone: fields.phone, address: fields.address,
    area: fields.area, lat: fields.lat ?? null, lng: fields.lng ?? null,
    job_description: fields.job_description, date: fields.date, start_time: fields.start_time,
    duration_minutes: fields.duration_minutes ?? 60, status: fields.status || 'Pending', notes: fields.notes
  });
  res.status(201).json(rowToAppt(db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(Number(r.lastInsertRowid))));
});

app.put('/api/appointments/:id', (req, res) => {
  const row = db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Appointment not found' });

  const { errors, b } = validateAppointment({ ...row, ...req.body }, true);
  if (errors.length) return res.status(400).json({ errors });

  let fields;
  try { fields = cleanAppointment({ ...row, ...b }); } catch (e) { return res.status(400).json({ errors: [e.message] }); }

  db.prepare(`
    UPDATE appointments SET customer_name=@customer_name, phone=@phone, address=@address, area=@area,
      lat=@lat, lng=@lng, job_description=@job_description, date=@date, start_time=@start_time,
      duration_minutes=@duration_minutes, status=@status, notes=@notes, updated_at=datetime('now')
    WHERE id=@id
  `).run({ ...fields, id: row.id });
  res.json(rowToAppt(db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(row.id)));
});

app.patch('/api/appointments/:id/status', (req, res) => {
  const status = req.body?.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'invalid status' });
  const r = db.prepare(`UPDATE appointments SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, Number(req.params.id));
  if (r.changes === 0) return res.status(404).json({ error: 'Appointment not found' });
  res.json(rowToAppt(db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(Number(req.params.id))));
});

app.patch('/api/appointments/:id/order', (req, res) => {
  const order = req.body?.route_order;
  if (!Number.isInteger(order) || order < 0) return res.status(400).json({ error: 'route_order must be a non-negative integer' });
  const r = db.prepare(`UPDATE appointments SET route_order = ?, updated_at = datetime('now') WHERE id = ?`).run(order, Number(req.params.id));
  if (r.changes === 0) return res.status(404).json({ error: 'Appointment not found' });
  res.json(rowToAppt(db.prepare(`SELECT * FROM appointments WHERE id = ?`).get(Number(req.params.id))));
});

app.delete('/api/appointments/:id', (req, res) => {
  const r = db.prepare(`DELETE FROM appointments WHERE id = ?`).run(Number(req.params.id));
  if (r.changes === 0) return res.status(404).json({ error: 'Appointment not found' });
  res.status(204).end();
});

// ---------- dashboard ----------

app.get('/api/dashboard', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const counts = {};
  for (const s of STATUSES) {
    counts[s.toLowerCase().replace(/\s+/g, '_')] =
      Number(db.prepare(`SELECT COUNT(*) c FROM appointments WHERE date = ? AND status = ?`).get(today, s).c);
  }
  const todays = db.prepare(`SELECT * FROM appointments WHERE date = ? ORDER BY start_time`).all(today).map(rowToAppt);
  const upcoming = db.prepare(`SELECT * FROM appointments WHERE date > ? AND status NOT IN ('Completed','Cancelled') ORDER BY date, start_time LIMIT 10`).all(today).map(rowToAppt);
  const now = new Date();
  const next = todays.find(a => a.start_time > now.toTimeString().slice(0, 5) && !['Completed', 'Cancelled'].includes(a.status));
  res.json({ date: today, counts: { total: todays.length, ...counts }, today: todays, next: next || null, upcoming });
});

// ---------- smart scheduling: grouping + route + detour ----------

app.post('/api/plan/route', async (req, res) => {
  const { date } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });

  const rows = db.prepare(`SELECT * FROM appointments WHERE date = ? AND status != 'Cancelled' ORDER BY route_order, start_time`).all(date).map(rowToAppt);
  const withCoords = rows.filter(r => r.lat != null && r.lng != null);
  if (withCoords.length < 1) return res.json({ appointments: rows, route: null, note: 'No located appointments for this date' });
  if (withCoords.length > 25) return res.status(400).json({ error: 'Too many appointments for one route (max 25)' });

  try {
    const route = await osrmRoute(withCoords.map(r => ({ lat: r.lat, lng: r.lng })));
    res.json({ appointments: rows, route, source: 'OSRM road routing' });
  } catch (e) {
    res.json({ appointments: rows, route: null, note: `Road routing unavailable (${e.message}). The route cannot be drawn right now; use the map markers and Google Maps directions instead.`, source: 'unavailable' });
  }
});

// Group appointments by geographical proximity (clustering on straight-line distance).
app.post('/api/plan/group', (req, res) => {
  const { date, threshold_km } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  const threshold = Number(threshold_km) || 15;

  const rows = db.prepare(`SELECT * FROM appointments WHERE date = ? AND status != 'Cancelled'`).all(date).map(rowToAppt);
  const withCoords = rows.filter(r => r.lat != null && r.lng != null);
  const withoutCoords = rows.filter(r => r.lat == null || r.lng == null);

  if (withCoords.length === 0) {
    return res.json({ groups: [], unlocated: withoutCoords, note: 'No located appointments for this date' });
  }

  function hav(a, b) {
    const R = 6371, toRad = x => x * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const groups = [];
  const used = new Set();
  for (const a of withCoords) {
    if (used.has(a.id)) continue;
    const group = [a];
    used.add(a.id);
    for (const b of withCoords) {
      if (used.has(b.id)) continue;
      if (group.some(g => hav(g, b) <= threshold)) {
        group.push(b);
        used.add(b.id);
      }
    }
    groups.push(group);
  }

  res.json({
    groups: groups.map((g, i) => ({
      name: g[0].area || `Area ${i + 1}`,
      appointments: g,
      centre: {
        lat: g.reduce((s, x) => s + x.lat, 0) / g.length,
        lng: g.reduce((s, x) => s + x.lng, 0) / g.length
      }
    })),
    unlocated: withoutCoords,
    note: 'Groups are based on straight-line distance (approximate); road travel between groups may be longer.'
  });
});

// 10-minute detour recommendation for a NEW appointment against an existing day's route.
app.post('/api/plan/detour', async (req, res) => {
  const { date, lat, lng, duration_minutes, start_time, id } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return res.status(400).json({ error: 'lat and lng are required for the new appointment' });

  const newDur = Number(duration_minutes) || 60;
  const rows = db.prepare(`SELECT * FROM appointments WHERE date = ? AND status != 'Cancelled' AND id != COALESCE(?, -1)`).all(date, id || null).map(rowToAppt);
  const withCoords = rows.filter(r => r.lat != null && r.lng != null);

  // overlap check (time-based, independent of routing)
  const overlaps = [];
  if (start_time && TIME_RE.test(String(start_time))) {
    const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const ns = toMin(start_time), ne = ns + newDur;
    for (const r of rows) {
      const rs = toMin(r.start_time), re = rs + r.duration_minutes;
      if (ns < re && rs < ne) overlaps.push(r);
    }
  }

  if (withCoords.length === 0) {
    return res.json({
      routing_available: false,
      base_route_minutes: null, best_insertion: null, extra_minutes: null,
      recommendation: 'no_existing_route',
      message: 'No located appointments on this date, so there is no route to compare against. The appointment can be scheduled freely.',
      overlaps
    });
  }

  const coords = [...withCoords.map(r => ({ lat: r.lat, lng: r.lng })), { lat: Number(lat), lng: Number(lng) }];
  const n = coords.length;
  const newIndex = n - 1;

  try {
    const durations = await osrmTable(coords); // minutes, n x n

    const baseOrder = withCoords.map((r, i) => i);
    let baseMinutes = 0;
    for (let i = 0; i + 1 < baseOrder.length; i++) baseMinutes += durations[baseOrder[i]][baseOrder[i + 1]];

    let best = null;
    for (let pos = 0; pos <= baseOrder.length; pos++) {
      const seq = [...baseOrder.slice(0, pos), newIndex, ...baseOrder.slice(pos)];
      let m = 0;
      for (let i = 0; i + 1 < seq.length; i++) m += durations[seq[i]][seq[i + 1]];
      if (!best || m < best.minutes) best = { pos, minutes: m, seq };
    }

    const extra = best.minutes - baseMinutes;
    let recommendation, message;
    if (extra <= 10) {
      recommendation = 'recommend';
      message = `Adding this job adds only ${extra} min of extra driving to the day's route (${best.pos === 0 ? 'before the first job' : best.pos === baseOrder.length ? 'after the last job' : 'between existing jobs'}). Good to add on this date.`;
    } else if (extra <= 20) {
      recommendation = 'caution';
      message = `Adding this job adds ${extra} min of extra driving to the day's route — above the 10-minute rule. Consider another day or a different grouping.`;
    } else {
      recommendation = 'another_day';
      message = `Adding this job adds ${extra} min of extra driving to the day's route. It is too far from the existing route; best scheduled on another day.`;
    }

    res.json({
      routing_available: true,
      base_route_minutes: baseMinutes,
      with_new_minutes: best.minutes,
      extra_minutes: extra,
      insertion_position: best.pos,
      recommendation,
      message,
      overlaps,
      source: 'OSRM road routing'
    });
  } catch (e) {
    res.json({
      routing_available: false,
      recommendation: 'unavailable',
      message: `Road routing is unavailable right now (${e.message}). The detour time could not be calculated — please check the distance manually on the map before deciding.`,
      overlaps
    });
  }
});

// geocoding via Nominatim (OpenStreetMap) - free, no key, subject to usage policy
const NOMINATIM = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
app.get('/api/geocode', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 3) return res.status(400).json({ error: 'Query too short' });
  try {
    const url = `${NOMINATIM}/search?q=${encodeURIComponent(q)}&format=json&limit=5&countrycodes=my`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'PlumbPlan/1.0 (plumbing scheduler)' },
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    res.json(data.map(d => ({ label: d.display_name, lat: Number(d.lat), lng: Number(d.lon) })));
  } catch (e) {
    res.status(502).json({ error: `Geocoding unavailable: ${e.message}` });
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => console.log(`PlumbPlan listening on http://localhost:${PORT}`));
