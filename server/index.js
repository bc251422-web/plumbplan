const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('./db');
const { osrmTable, osrmRoute } = require('./routing');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---------- attachments (photo / video upload) ----------

const UPLOAD_DIR = process.env.PLUMBPLAN_UPLOADS || path.join(__dirname, 'uploads');
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;  // 10 MB
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// serve uploaded files (read-only; names are server-generated random IDs)
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', immutable: true }));

const rowToAttachment = (r) => ({
  ...r, id: Number(r.id), appointment_id: Number(r.appointment_id), size_bytes: Number(r.size_bytes),
  url: '/uploads/' + r.filename
});

// Minimal multipart/form-data parser (avoids extra dependencies; validates
// content-type and size while streaming parts into buffers).
function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const m = /^multipart\/form-data;\s*boundary=(.+)$/i.exec(contentType);
    if (!m) return reject(new Error('Expected multipart/form-data'));
    const boundary = Buffer.from('--' + m[1]);
    const chunks = [];
    let total = 0;
    // hard cap: two max-size videos plus multipart overhead
    const CAP = 2 * MAX_VIDEO_BYTES + 10 * 1024 * 1024;
    req.on('data', c => {
      total += c.length;
      if (total > CAP) { reject(new Error('Upload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve({ buffer: Buffer.concat(chunks), boundary }));
    req.on('error', reject);
  });
}

function splitParts(buffer, boundary) {
  const parts = [];
  let start = 0;
  while (true) {
    const idx = buffer.indexOf(boundary, start);
    if (idx === -1) break;
    if (start > 0) {
      // previous part ends 2 bytes before this boundary (CRLF)
      parts.push(buffer.slice(start, Math.max(start, idx - 2)));
    }
    // skip boundary line and its CRLF
    start = idx + boundary.length + 2;
    // a closing boundary is followed by '--'
    if (buffer.slice(start, start + 2).toString() === '--') break;
  }
  return parts;
}

function parsePart(part) {
  // part = headers \r\n\r\n content
  const headerEnd = part.indexOf('\r\n\r\n');
  if (headerEnd === -1) return null;
  const headerText = part.slice(0, headerEnd).toString();
  const content = part.slice(headerEnd + 4);
  const dispMatch = /content-disposition:\s*form-data;\s*name="([^"]*)"(?:;\s*filename="([^"]*)")?/i.exec(headerText);
  if (!dispMatch) return null;
  const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headerText);
  return {
    name: dispMatch[1],
    filename: dispMatch[2] || null,
    mime: typeMatch ? typeMatch[1].trim().toLowerCase() : null,
    content
  };
}

app.post('/api/appointments/:id/attachments', async (req, res) => {
  const apptId = Number(req.params.id);
  const appt = db.prepare(`SELECT id FROM appointments WHERE id = ?`).get(apptId);
  if (!appt) return res.status(404).json({ error: 'Appointment not found' });

  let parsed;
  try {
    parsed = await parseMultipart(req);
  } catch (e) {
    return res.status(413).json({ error: e.message });
  }

  const saved = [];
  const errors = [];
  const insert = db.prepare(`INSERT INTO attachments (appointment_id, filename, original_name, mime_type, size_bytes, kind) VALUES (?,?,?,?,?,?)`);

  for (const part of splitParts(parsed.buffer, parsed.boundary)) {
    const p = parsePart(part);
    if (!p || !p.filename || p.content.length === 0) continue; // skip empty fields/files
    if (!/^file\d*$/.test(p.name)) continue;

    const isPhoto = PHOTO_TYPES[p.mime];
    const isVideo = VIDEO_TYPES[p.mime];
    if (!isPhoto && !isVideo) {
      errors.push(`${p.filename}: unsupported file type (allowed: JPG, JPEG, PNG, WEBP, MP4, MOV)`);
      continue;
    }
    const limit = isPhoto ? MAX_PHOTO_BYTES : MAX_VIDEO_BYTES;
    if (p.content.length > limit) {
      errors.push(`${p.filename}: too large (${(p.content.length / 1048576).toFixed(1)} MB, max ${isPhoto ? 10 : 100} MB)`);
      continue;
    }
    const ext = isPhoto ? PHOTO_TYPES[p.mime] : VIDEO_TYPES[p.mime];
    // server-generated name: never derived from user input
    const storedName = crypto.randomBytes(16).toString('hex') + '.' + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, storedName), p.content);
    const info = insert.run(apptId, storedName, p.filename.slice(0, 200), p.mime, p.content.length, isPhoto ? 'photo' : 'video');
    saved.push(rowToAttachment(db.prepare(`SELECT * FROM attachments WHERE id = ?`).get(Number(info.lastInsertRowid))));
  }

  if (!saved.length && errors.length) return res.status(400).json({ error: errors.join('; '), errors });
  res.status(201).json({ saved, errors });
});

app.get('/api/appointments/:id/attachments', (req, res) => {
  const rows = db.prepare(`SELECT * FROM attachments WHERE appointment_id = ? ORDER BY id`).all(Number(req.params.id));
  res.json(rows.map(rowToAttachment));
});

app.delete('/api/attachments/:id', (req, res) => {
  const row = db.prepare(`SELECT * FROM attachments WHERE id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Attachment not found' });
  try { fs.unlinkSync(path.join(UPLOAD_DIR, row.filename)); } catch (_) { /* file already gone */ }
  db.prepare(`DELETE FROM attachments WHERE id = ?`).run(Number(req.params.id));
  res.status(204).end();
});


// ---------- timezone-safe date helpers (machine runs at UTC+8, Malaysia) ----------

// Local calendar date (YYYY-MM-DD) regardless of server timezone.
function localTodayStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHM = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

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
  customer_id: r.customer_id == null ? null : Number(r.customer_id),
  attachment_count: Number(db.prepare(`SELECT COUNT(*) c FROM attachments WHERE appointment_id = ?`).get(Number(r.id)).c)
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
  const today = localTodayStr();
  const counts = {};
  for (const s of STATUSES) {
    counts[s.toLowerCase().replace(/\s+/g, '_')] =
      Number(db.prepare(`SELECT COUNT(*) c FROM appointments WHERE date = ? AND status = ?`).get(today, s).c);
  }
  const todays = db.prepare(`SELECT * FROM appointments WHERE date = ? ORDER BY start_time`).all(today).map(rowToAppt);
  const upcoming = db.prepare(`SELECT * FROM appointments WHERE date > ? AND status NOT IN ('Completed','Cancelled') ORDER BY date, start_time LIMIT 10`).all(today).map(rowToAppt);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const next = todays.find(a => toMin(a.start_time) > nowMin && !['Completed', 'Cancelled'].includes(a.status));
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

// Travel-aware clash detection for one day's appointments.
// Flags (a) direct time overlaps including job duration, and (b) too-tight gaps:
// when the free gap between two jobs is shorter than the road travel time
// between them, the schedule is unrealistic.
async function detectClashes(rows, newAppt = null) {
  const list = newAppt ? [...rows, { ...newAppt, customer_name: newAppt.customer_name || 'New appointment' }] : rows;
  const active = list.filter(a => a.status !== 'Cancelled');
  const clashes = { overlaps: [], tight_gaps: [], routing_available: false };

  // 1) direct overlap of [start, start+duration]
  const sorted = [...active].sort((a, b) => toMin(a.start_time) - toMin(b.start_time));
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const aEnd = toMin(a.start_time) + a.duration_minutes;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (toMin(b.start_time) < aEnd) {
        clashes.overlaps.push({
          a: { id: a.id, customer_name: a.customer_name, start_time: a.start_time, duration_minutes: a.duration_minutes },
          b: { id: b.id, customer_name: b.customer_name, start_time: b.start_time, duration_minutes: b.duration_minutes }
        });
      } else break;
    }
  }

  // 2) travel-time check on consecutive jobs (road routing when available)
  const consecutive = [];
  for (let i = 0; i + 1 < sorted.length; i++) consecutive.push([sorted[i], sorted[i + 1]]);
  const pairs = consecutive.filter(([a, b]) => a.lat != null && b.lat != null);
  if (pairs.length) {
    try {
      const durations = await osrmTable(pairs.map(([a, b]) => [a, b]).flat().map(c => ({ lat: c.lat, lng: c.lng })));
      // osrmTable returns one matrix for all coords; consecutive pairs share indices (0,1), (1,2)...
      const coords = pairs.map(([a, b]) => [a, b]).flat();
      let idx = 0;
      for (let p = 0; p < pairs.length; p++) {
        const [a, b] = pairs[p];
        const travel = durations[idx][idx + 1];
        idx += 2;
        const gap = toMin(b.start_time) - (toMin(a.start_time) + a.duration_minutes);
        if (gap < travel) {
          clashes.tight_gaps.push({
            after: a.customer_name, before: b.customer_name,
            gap_minutes: gap, travel_minutes: travel
          });
        }
      }
      clashes.routing_available = true;
    } catch (e) {
      clashes.routing_available = false;
    }
  }
  return clashes;
}

// 10-minute detour recommendation for a NEW appointment against an existing day's route.
// Verdict combines BOTH the route check (extra driving <= 10 min) and the schedule check
// (no clash / enough travel time). A job that saves driving but clashes in time is NOT
// recommended outright.
app.post('/api/plan/detour', async (req, res) => {
  const { date, lat, lng, duration_minutes, start_time, id, customer_name } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return res.status(400).json({ error: 'lat and lng are required for the new appointment' });

  const newDur = Number(duration_minutes) || 60;
  const rows = db.prepare(`SELECT * FROM appointments WHERE date = ? AND status != 'Cancelled' AND id != COALESCE(?, -1)`).all(date, id || null).map(rowToAppt);
  const withCoords = rows.filter(r => r.lat != null && r.lng != null);

  // clash detection including the new appointment (time + travel)
  const newAppt = start_time && TIME_RE.test(String(start_time))
    ? { id: id || 'new', customer_name: customer_name || 'New appointment', start_time, duration_minutes: newDur, status: 'Pending', lat: Number(lat), lng: Number(lng) }
    : null;
  const clashes = newAppt ? await detectClashes(rows, newAppt) : { overlaps: [], tight_gaps: [], routing_available: false };
  const hasScheduleProblem = clashes.overlaps.length > 0 || clashes.tight_gaps.length > 0;

  if (withCoords.length === 0) {
    return res.json({
      routing_available: false,
      base_route_minutes: null, with_new_minutes: null, extra_minutes: null,
      recommendation: hasScheduleProblem ? 'schedule_conflict' : 'no_existing_route',
      message: hasScheduleProblem
        ? 'No located appointments on this date, but the requested time clashes with existing bookings (see conflicts below).'
        : 'No located appointments on this date, so there is no route to compare against. The appointment can be scheduled freely.',
      clashes
    });
  }

  const coords = [...withCoords.map(r => ({ lat: r.lat, lng: r.lng })), { lat: Number(lat), lng: Number(lng) }];
  const newIndex = coords.length - 1;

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
      if (hasScheduleProblem) {
        recommendation = 'schedule_conflict';
        message = `The route fits (only ${extra} min extra driving), but the requested time does not work — see the conflicts below. Choose a different start time.`;
      } else {
        recommendation = 'recommend';
        message = `Adding this job adds only ${extra} min of extra driving to the day's route (${best.pos === 0 ? 'before the first job' : best.pos === baseOrder.length ? 'after the last job' : 'between existing jobs'}). Good to add on this date.`;
      }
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
      clashes,
      source: 'OSRM road routing'
    });
  } catch (e) {
    res.json({
      routing_available: false,
      recommendation: hasScheduleProblem ? 'schedule_conflict' : 'unavailable',
      message: `Road routing is unavailable right now (${e.message}). The detour time could not be calculated — please check the distance manually on the map before deciding.`,
      clashes
    });
  }
});

// Suggested sequence for a day: order jobs by road travel (nearest-neighbour from the
// earliest job), report per-leg travel times and any schedule problems. Read-only —
// applying the order is a separate, explicit approval step (/api/plan/apply-order).
app.post('/api/plan/suggest', async (req, res) => {
  const { date } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });

  const rows = db.prepare(`SELECT * FROM appointments WHERE date = ? AND status != 'Cancelled'`).all(date).map(rowToAppt);
  const located = rows.filter(r => r.lat != null && r.lng != null);
  const unlocated = rows.filter(r => r.lat == null || r.lng == null);

  if (located.length === 0) {
    return res.json({ suggested: [], unlocated, clashes: await detectClashes(rows), routing_available: false, note: 'No located appointments for this date.' });
  }

  try {
    const durations = await osrmTable(located.map(r => ({ lat: r.lat, lng: r.lng })));

    // current order (by start_time) and its total driving
    const currentOrder = located.map((r, i) => i);
    const currentMinutes = routeMinutes(currentOrder, durations);

    // nearest-neighbour route starting from the earliest-start job
    const startIdx = located.reduce((best, r, i) => toMin(r.start_time) < toMin(located[best].start_time) ? i : best, 0);
    const unvisited = new Set(currentOrder.filter(i => i !== startIdx));
    const suggestedOrder = [startIdx];
    while (unvisited.size) {
      const last = suggestedOrder[suggestedOrder.length - 1];
      let nextIdx = null, nextMin = Infinity;
      for (const i of unvisited) {
        if (durations[last][i] < nextMin) { nextMin = durations[last][i]; nextIdx = i; }
      }
      suggestedOrder.push(nextIdx);
      unvisited.delete(nextIdx);
    }
    const suggestedMinutes = routeMinutes(suggestedOrder, durations);

    const clashes = await detectClashes(rows);

    res.json({
      routing_available: true,
      current_order: currentOrder.map(i => located[i]),
      current_minutes: currentMinutes,
      suggested_order: suggestedOrder.map(i => located[i]),
      suggested_minutes: suggestedMinutes,
      saves_minutes: currentMinutes - suggestedMinutes,
      legs: suggestedOrder.slice(0, -1).map((i, k) => ({
        from: located[i].customer_name, to: located[suggestedOrder[k + 1]].customer_name,
        travel_minutes: durations[i][suggestedOrder[k + 1]]
      })),
      unlocated,
      clashes,
      source: 'OSRM road routing'
    });
  } catch (e) {
    res.json({
      routing_available: false,
      suggested: [],
      current_order: located,
      unlocated,
      clashes: await detectClashes(rows),
      note: `Road routing unavailable (${e.message}). Sequence shown by start time only; travel times unknown.`
    });
  }
});

function routeMinutes(order, durations) {
  let m = 0;
  for (let i = 0; i + 1 < order.length; i++) m += durations[order[i]][order[i + 1]];
  return m;
}

// Apply a suggested/approved visiting order (explicit user approval only —
// appointment start times are NEVER modified automatically).
app.post('/api/plan/apply-order', (req, res) => {
  const { date, ids } = req.body || {};
  if (!DATE_RE.test(String(date || ''))) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  if (!Array.isArray(ids) || !ids.every(Number.isInteger)) return res.status(400).json({ error: 'ids must be an array of appointment ids' });

  const stmt = db.prepare(`UPDATE appointments SET route_order = ?, updated_at = datetime('now') WHERE id = ? AND date = ?`);
  db.exec('BEGIN');
  try {
    ids.forEach((id, i) => {
      const r = stmt.run(i + 1, id, date);
      if (r.changes === 0) throw new Error(`Appointment ${id} not found on ${date}`);
    });
    db.exec('COMMIT');
    res.json({ ok: true, applied: ids.length });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(404).json({ error: e.message });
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
