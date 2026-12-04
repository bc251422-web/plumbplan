/* PlumbPlan front-end application logic */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const STATUS_CLASS = {
  'Pending': 'badge-Pending', 'Confirmed': 'badge-Confirmed', 'In Progress': 'badge-InProgress',
  'Completed': 'badge-Completed', 'Cancelled': 'badge-Cancelled'
};

let pendingGeocode = null; // {lat, lng, label} chosen in the appointment form

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.className = 'toast'; }, 3500);
}

function fmtDuration(min) {
  if (min >= 60) {
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  return `${min}m`;
}

function todayStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/* ---------------- navigation ---------------- */

$$('.nav-link').forEach(link => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    $$('.nav-link').forEach(l => l.classList.remove('active'));
    link.classList.add('active');
    $$('.page').forEach(p => p.classList.remove('active'));
    $(`#page-${link.dataset.page}`).classList.add('active');
    if (link.dataset.page === 'dashboard') loadDashboard();
    if (link.dataset.page === 'appointments') loadAppointments();
    if (link.dataset.page === 'calendar') loadCalendar();
    if (link.dataset.page === 'customers') loadCustomers();
    if (link.dataset.page === 'map') loadMap();
  });
});

/* ---------------- dashboard ---------------- */

async function loadDashboard() {
  try {
    const d = await API.get('/api/dashboard');
    $('#dashDate').textContent = new Date().toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#statTotal').textContent = d.counts.total;
    $('#statPending').textContent = d.counts.pending;
    $('#statConfirmed').textContent = d.counts.confirmed;
    $('#statCompleted').textContent = d.counts.completed;

    $('#nextAppointment').innerHTML = d.next
      ? `<div class="appt-item"><div class="appt-time">${esc(d.next.start_time)}<span class="dur">${fmtDuration(d.next.duration_minutes)}</span></div>
         <div class="appt-main"><span class="name">${esc(d.next.customer_name)}</span> — ${esc(d.next.job_description)}
         <div class="area">📍 ${esc(d.next.area || d.next.address)}</div></div>
         <span class="badge ${STATUS_CLASS[d.next.status]}">${esc(d.next.status)}</span></div>`
      : '<p class="muted">No more appointments today. Time for a cup of kopi! ☕</p>';

    $('#todayList').innerHTML = d.today.length
      ? d.today.map(a => apptRow(a)).join('')
      : '<p class="muted">No appointments today.</p>';
    $('#upcomingList').innerHTML = d.upcoming.length
      ? d.upcoming.map(a => apptRow(a)).join('')
      : '<p class="muted">No upcoming appointments.</p>';
    bindApptActions();
  } catch (e) {
    toast('Failed to load dashboard: ' + e.message, true);
  }
}

function apptRow(a) {
  return `<div class="appt-item" data-id="${a.id}">
    <div class="appt-time">${esc(a.start_time)}<span class="dur">${fmtDuration(a.duration_minutes)}</span></div>
    <div class="appt-main">
      <span class="name">${esc(a.customer_name)}</span> <span class="badge ${STATUS_CLASS[a.status]}">${esc(a.status)}</span>
      <div class="desc">${esc(a.job_description)}</div>
      <div class="area">📍 ${esc(a.area || '')} · ${esc(a.address)}</div>
    </div>
    <div class="appt-actions">
      <button class="btn btn-sm btn-ghost act-edit">Edit</button>
      <button class="btn btn-sm btn-ghost act-status">Status</button>
      <button class="btn btn-sm btn-danger act-del">Delete</button>
    </div>
  </div>`;
}

function bindApptActions() {
  $$('.appt-item').forEach(item => {
    const id = item.dataset.id;
    item.querySelector('.act-edit')?.addEventListener('click', () => openAppointmentForm(Number(id)));
    item.querySelector('.act-del')?.addEventListener('click', () => deleteAppointment(Number(id)));
    item.querySelector('.act-status')?.addEventListener('click', () => cycleStatus(Number(id), item));
  });
}

async function cycleStatus(id, item) {
  const order = ['Pending', 'Confirmed', 'In Progress', 'Completed'];
  const current = item.querySelector('.badge')?.textContent.trim();
  if (current === 'Completed') { toast('Job already completed'); return; }
  const next = order[(order.indexOf(current) + 1) % order.length] || 'Pending';
  try {
    await API.patch(`/api/appointments/${id}/status`, { status: next });
    toast(`Status changed to ${next}`);
    refreshAll();
  } catch (e) { toast(e.message, true); }
}

async function deleteAppointment(id) {
  if (!confirm('Delete this appointment? This cannot be undone.')) return;
  try {
    await API.del(`/api/appointments/${id}`);
    toast('Appointment deleted');
    refreshAll();
  } catch (e) { toast(e.message, true); }
}

function refreshAll() {
  const active = $('.page.active')?.id || '';
  if (active.includes('dashboard')) loadDashboard();
  if (active.includes('appointments')) loadAppointments();
  if (active.includes('calendar')) loadCalendar();
  if (active.includes('customers')) loadCustomers();
  if (active.includes('map')) loadMap();
}

/* ---------------- appointments list ---------------- */

async function loadAppointments() {
  const params = new URLSearchParams();
  if ($('#filterDate').value) params.set('date', $('#filterDate').value);
  if ($('#filterStatus').value) params.set('status', $('#filterStatus').value);
  try {
    const rows = await API.get('/api/appointments' + (params.toString() ? '?' + params : ''));
    $('#appointmentsList').innerHTML = rows.length
      ? rows.map(a => apptRow(a)).join('')
      : '<p class="muted">No appointments match the filters.</p>';
    bindApptActions();
  } catch (e) { toast(e.message, true); }
}

$('#filterDate').addEventListener('change', loadAppointments);
$('#filterStatus').addEventListener('change', loadAppointments);
$('#btnClearFilter').addEventListener('click', () => {
  $('#filterDate').value = '';
  $('#filterStatus').value = '';
  loadAppointments();
});

/* ---------------- appointment form (modal) ---------------- */

function openAppointmentForm(id = null, preset = {}) {
  pendingGeocode = null;
  $('#formError').classList.remove('show');
  $('#fGeoResults').innerHTML = '';
  if (id) {
    API.get(`/api/appointments/${id}`).then(a => {
      $('#modalTitle').textContent = 'Edit Appointment';
      $('#fId').value = a.id;
      $('#fName').value = a.customer_name;
      $('#fPhone').value = a.phone;
      $('#fAddress').value = a.address;
      $('#fArea').value = a.area || '';
      $('#fJob').value = a.job_description;
      $('#fDate').value = a.date;
      $('#fTime').value = a.start_time;
      $('#fDuration').value = a.duration_minutes;
      $('#fStatus').value = a.status;
      $('#fNotes').value = a.notes || '';
      if (a.lat != null) pendingGeocode = { lat: a.lat, lng: a.lng, label: a.address };
    }).catch(e => toast(e.message, true));
  } else {
    $('#modalTitle').textContent = 'New Appointment';
    $('#apptForm').reset();
    $('#fId').value = '';
    $('#fDate').value = preset.date || todayStr();
    if (preset.time) $('#fTime').value = preset.time;
    $('#fDuration').value = 60;
    $('#fStatus').value = 'Pending';
  }
  $('#modalBackdrop').classList.add('open');
}

$('#btnNewAppointment').addEventListener('click', () => openAppointmentForm());
$('#btnCancelForm').addEventListener('click', () => $('#modalBackdrop').classList.remove('open'));
$('#modalBackdrop').addEventListener('click', (e) => {
  if (e.target === $('#modalBackdrop')) $('#modalBackdrop').classList.remove('open');
});

$('#apptForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#formError');
  err.classList.remove('show');

  const body = {
    customer_name: $('#fName').value.trim(),
    phone: $('#fPhone').value.trim(),
    address: $('#fAddress').value.trim(),
    area: $('#fArea').value.trim(),
    job_description: $('#fJob').value.trim(),
    date: $('#fDate').value,
    start_time: $('#fTime').value,
    duration_minutes: Number($('#fDuration').value),
    status: $('#fStatus').value,
    notes: $('#fNotes').value.trim()
  };
  if (pendingGeocode) { body.lat = pendingGeocode.lat; body.lng = pendingGeocode.lng; }

  const id = $('#fId').value;
  try {
    if (id) {
      await API.put(`/api/appointments/${id}`, body);
      toast('Appointment updated');
    } else {
      await API.post('/api/appointments', body);
      toast('Appointment saved');
    }
    $('#modalBackdrop').classList.remove('open');
    refreshAll();
  } catch (e2) {
    err.textContent = e2.message;
    err.classList.add('show');
  }
});

// geocode search inside the form
$('#fGeoBtn').addEventListener('click', () => doGeocodeSearch($('#fGeoSearch').value, '#fGeoResults', (r) => {
  pendingGeocode = r;
  $('#fGeoResults').innerHTML = `<div class="geo-result" style="background:var(--blue-light)">📍 Pinned: ${esc(r.label)}</div>`;
}));

async function doGeocodeSearch(query, resultsSel, onPick) {
  const box = $(resultsSel);
  if (!query || query.trim().length < 3) { box.innerHTML = '<p class="muted">Type at least 3 characters to search.</p>'; return; }
  box.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const results = await API.get('/api/geocode?q=' + encodeURIComponent(query));
    if (!results.length) { box.innerHTML = '<p class="muted">No location found. Try adding the town/state, e.g. "Dengkil, Selangor".</p>'; return; }
    box.innerHTML = results.map((r, i) => `<button type="button" class="geo-result" data-i="${i}">${esc(r.label)}</button>`).join('');
    box.querySelectorAll('.geo-result').forEach(btn => {
      btn.addEventListener('click', () => onPick(results[Number(btn.dataset.i)]));
    });
  } catch (e) {
    box.innerHTML = `<p class="muted">Location search unavailable (${esc(e.message)}). You can still save the appointment without a map pin.</p>`;
  }
}

/* ---------------- calendar ---------------- */

const cal = { view: 'day', date: todayStr(), weekStart: null };

function calLabel() {
  const d = new Date(cal.date + 'T00:00:00');
  if (cal.view === 'day') return d.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const ws = new Date(cal.weekStart + 'T00:00:00');
  const we = new Date(cal.weekStart); we.setDate(we.getDate() + 6);
  return `${ws.getDate()} ${ws.toLocaleString('en', { month: 'short' })} – ${we.getDate()} ${we.toLocaleString('en', { month: 'short' })} ${we.getFullYear()}`;
}

async function loadCalendar() {
  if (!cal.weekStart) cal.weekStart = mondayOf(cal.date);
  $('#calLabel').textContent = calLabel();

  let appts;
  try {
    if (cal.view === 'day') {
      appts = await API.get('/api/appointments?date=' + cal.date);
      renderDayView(appts);
    } else {
      appts = await API.get('/api/appointments');
      renderWeekView(appts);
    }
  } catch (e) { toast(e.message, true); }
}

function mondayOf(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function toMin(t) { return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); }
function toHM(m) { return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

function findOverlaps(appts) {
  const flags = new Array(appts.length).fill(false);
  const sorted = appts.map((a, i) => ({ i, s: toMin(a.start_time), e: toMin(a.start_time) + a.duration_minutes }))
    .sort((x, y) => x.s - y.s);
  for (let k = 0; k + 1 < sorted.length; k++) {
    if (sorted[k].e > sorted[k + 1].s) { flags[sorted[k].i] = true; flags[sorted[k + 1].i] = true; }
  }
  return flags;
}

function renderDayView(appts) {
  const overlaps = findOverlaps(appts);
  let html = '<div class="cal-day">';
  for (let h = 6; h <= 20; h++) {
    html += `<div class="cal-slot"><div class="cal-hour">${String(h).padStart(2, '0')}:00</div><div class="cal-events">`;
    appts.forEach((a, i) => {
      const s = toMin(a.start_time);
      if (s >= h * 60 && s < (h + 1) * 60) {
        html += `<div class="cal-event ${overlaps[i] ? 'overlap' : ''}" data-id="${a.id}">
          <div class="t">${esc(a.start_time)}–${toHM(toMin(a.start_time) + a.duration_minutes)} ${overlaps[i] ? '⚠ overlap' : ''}</div>
          <div class="n">${esc(a.customer_name)} · ${esc(a.job_description)}</div>
          <div class="n muted">📍 ${esc(a.area || '')}</div>
        </div>`;
      }
    });
    html += '</div></div>';
  }
  html += '</div><p class="muted" style="margin-top:8px">Tip: click a job to edit it. ⚠ marks overlapping appointments.</p>';
  $('#calendarView').innerHTML = html;
  bindCalEvents();
}

function renderWeekView(allAppts) {
  const weekDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  let html = '<div class="cal-week">';
  for (let i = 0; i < 7; i++) {
    const ds = addDays(cal.weekStart, i);
    const dayAppts = allAppts.filter(a => a.date === ds && a.status !== 'Cancelled');
    const overlaps = findOverlaps(dayAppts);
    const d = new Date(ds + 'T00:00:00');
    html += `<div class="cal-week-col"><div class="wd">${weekDays[i]}<div class="d">${d.getDate()}</div></div>`;
    dayAppts.sort((a, b) => a.start_time.localeCompare(b.start_time));
    dayAppts.forEach((a, j) => {
      html += `<div class="cal-week-event ${overlaps[j] ? 'overlap' : ''}" data-id="${a.id}">
        ${esc(a.start_time)} ${esc(a.customer_name)}<br>${esc(a.area || '')} ${overlaps[j] ? '⚠' : ''}</div>`;
    });
    if (!dayAppts.length) html += '<p class="muted" style="font-size:12.5px">—</p>';
    html += '</div>';
  }
  html += '</div>';
  $('#calendarView').innerHTML = html;
  bindCalEvents();
}

function bindCalEvents() {
  $$('.cal-event, .cal-week-event').forEach(el => {
    el.addEventListener('click', () => openAppointmentForm(Number(el.dataset.id)));
  });
}

$('#calPrev').addEventListener('click', () => { shiftCalendar(-1); });
$('#calNext').addEventListener('click', () => { shiftCalendar(1); });
$('#calToday').addEventListener('click', () => { cal.date = todayStr(); cal.weekStart = mondayOf(cal.date); loadCalendar(); });
$('#calViewDay').addEventListener('click', () => { cal.view = 'day'; toggleCalView(); loadCalendar(); });
$('#calViewWeek').addEventListener('click', () => { cal.view = 'week'; cal.weekStart = mondayOf(cal.date); toggleCalView(); loadCalendar(); });

function toggleCalView() {
  $('#calViewDay').classList.toggle('active', cal.view === 'day');
  $('#calViewWeek').classList.toggle('active', cal.view === 'week');
}

function shiftCalendar(n) {
  if (cal.view === 'day') {
    cal.date = addDays(cal.date, n);
    cal.weekStart = mondayOf(cal.date);
  } else {
    cal.weekStart = addDays(cal.weekStart, n * 7);
    cal.date = addDays(cal.date, n * 7);
  }
  loadCalendar();
}

/* ---------------- map ---------------- */

let mapObj = null;
let routeLine = null;

async function loadMap() {
  const date = $('#mapDate').value || todayStr();
  $('#mapDate').value = date;

  if (!mapObj) {
    mapObj = L.map('mapView').setView([2.9, 101.7], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors'
    }).addTo(mapObj);
  }

  // clear previous markers/route
  mapObj.eachLayer(l => { if (l instanceof L.Marker || l instanceof L.Polyline) mapObj.removeLayer(l); });
  if (routeLine) { routeLine = null; }

  try {
    const rows = (await API.get('/api/appointments?date=' + date)).filter(a => a.status !== 'Cancelled');
    const located = rows.filter(a => a.lat != null && a.lng != null);
    const bounds = [];

    located.forEach((a, i) => {
      const marker = L.marker([a.lat, a.lng]).addTo(mapObj)
        .bindPopup(`<div class="pn">${i + 1}. ${esc(a.customer_name)}</div>
          ${esc(a.job_description)}<br>🕒 ${esc(a.start_time)} (${fmtDuration(a.duration_minutes)})<br>
          <a href="https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}" target="_blank" rel="noopener">Open directions in Google Maps</a>`);
      marker.bindTooltip(`${i + 1}. ${a.customer_name} (${a.start_time})`, { permanent: false });
      bounds.push([a.lat, a.lng]);
    });

    if ($('#mapShowRoute').checked && located.length >= 2) {
      const plan = await API.post('/api/plan/route', { date });
      if (plan.route) {
        routeLine = L.polyline(plan.route.geometry, { color: '#1976d2', weight: 4 }).addTo(mapObj);
        $('#mapLegend').textContent = `Route for ${date}: ${plan.route.durationMinutes} min driving, ${plan.route.distanceKm} km (${plan.source}). Click a marker for Google Maps directions.`;
      } else {
        $('#mapLegend').textContent = plan.note || '';
      }
    } else {
      $('#mapLegend').textContent = `${located.length} located appointment(s) on ${date}. Click a marker for Google Maps directions.`;
    }

    if (bounds.length) mapObj.fitBounds(bounds, { padding: [30, 30] });
    else $('#mapLegend').textContent = `No located appointments on ${date}.`;
    if (rows.length > located.length) {
      $('#mapLegend').textContent += ` (${rows.length - located.length} without map pin)`;
    }
  } catch (e) {
    $('#mapLegend').textContent = 'Failed to load map data: ' + e.message;
  }
}

$('#mapDate').addEventListener('change', loadMap);
$('#mapShowRoute').addEventListener('change', loadMap);

/* ---------------- smart planner ---------------- */

$('#planDate').value = todayStr();
$('#detourDate').value = todayStr();

$('#btnPlanGroup').addEventListener('click', loadPlannerGroups);
$('#btnPlanRoute').addEventListener('click', showPlannerRoute);

async function loadPlannerGroups() {
  const date = $('#planDate').value;
  if (!date) { toast('Pick a date first', true); return; }
  $('#planStatus').textContent = 'Grouping…';
  try {
    const data = await API.post('/api/plan/group', { date, threshold_km: Number($('#planThreshold').value) });
    $('#planStatus').textContent = '';

    let html = '';
    if (!data.groups.length && !data.unlocated?.length) {
      html = '<p class="muted">No appointments on this date. Add some first.</p>';
    } else {
      html = data.groups.map((g, i) => {
        const items = g.appointments.map(a => `<div class="appt-item"><div class="appt-time">${esc(a.start_time)}</div>
          <div class="appt-main"><span class="name">${esc(a.customer_name)}</span>
          <div class="desc">${esc(a.job_description)}</div>
          <div class="area">📍 ${esc(a.area || '')}</div></div>
          <span class="badge ${STATUS_CLASS[a.status]}">${esc(a.status)}</span></div>`).join('');
        return `<div class="group-card"><h3>${esc(g.name)} — ${g.appointments.length} job(s)</h3>${items}
          <button class="btn btn-sm btn-ghost pg-book" data-lat="${g.centre.lat}" data-lng="${g.centre.lng}" data-area="${esc(g.name)}">Focus this area one day</button></div>`;
      }).join('');
      if (data.unlocated?.length) {
        html += `<div class="card"><h2>Not on the map</h2><p class="muted">${data.unlocated.length} appointment(s) have no map pin. Edit them and use "Find on map" so they can be grouped.</p></div>`;
      }
    }
    $('#plannerResults').innerHTML = html;
    $$('.pg-book').forEach(btn => {
      btn.addEventListener('click', () => {
        if (mapObj) { mapObj.setView([btn.dataset.lat, btn.dataset.lng], 13); }
        $$('.nav-link').forEach(l => l.classList.toggle('active', l.dataset.page === 'map'));
        $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-map'));
        loadMap();
      });
    });
  } catch (e) {
    $('#planStatus').textContent = '';
    toast(e.message, true);
  }
}

async function showPlannerRoute() {
  const date = $('#planDate').value;
  if (!date) { toast('Pick a date first', true); return; }
  $('#planStatus').textContent = 'Calculating route…';
  try {
    const plan = await API.post('/api/plan/route', { date });
    $('#planStatus').textContent = '';
    let html = '';
    if (plan.route) {
      html = `<div class="card"><h2>Route for ${esc(date)}</h2>
        <p><strong>${plan.route.durationMinutes} minutes</strong> driving, ${plan.route.distanceKm} km, ${plan.appointments.filter(a => a.lat != null).length} stops (${esc(plan.source)}).</p>
        <ol>${plan.appointments.filter(a => a.lat != null).map(a => `<li>${esc(a.start_time)} — ${esc(a.customer_name)}, ${esc(a.area || '')}</li>`).join('')}</ol>
        <p class="muted">View it on the <a href="#" class="goto-map">Map page</a>. Confirmed appointment times are never changed automatically.</p></div>`;
    } else {
      html = `<div class="card"><h2>Route for ${esc(date)}</h2><p class="muted">${esc(plan.note || 'Route unavailable.')}</p></div>`;
    }
    $('#plannerResults').innerHTML = html;
    $('.goto-map')?.addEventListener('click', (e) => {
      e.preventDefault();
      $$('.nav-link').forEach(l => l.classList.toggle('active', l.dataset.page === 'map'));
      $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-map'));
      $('#mapDate').value = date;
      loadMap();
    });
  } catch (e) {
    $('#planStatus').textContent = '';
    toast(e.message, true);
  }
}

/* ---------------- 10-minute detour check ---------------- */

let detourGeocode = null;

$('#btnDetourSearch').addEventListener('click', () => {
  detourGeocode = null;
  doGeocodeSearch($('#detourLocation').value, '#detourGeoResults', (r) => {
    detourGeocode = r;
    $('#detourGeoResults').innerHTML = `<div class="geo-result" style="background:var(--blue-light)">📍 Selected: ${esc(r.label)}</div>`;
  });
});

$('#btnDetourCheck').addEventListener('click', async () => {
  const date = $('#detourDate').value;
  if (!date) { toast('Pick a date', true); return; }
  if (!detourGeocode) { toast('Search and select a location first', true); return; }

  const result = $('#detourResult');
  result.innerHTML = '<p class="muted">Checking route…</p>';
  try {
    const data = await API.post('/api/plan/detour', {
      date,
      lat: detourGeocode.lat,
      lng: detourGeocode.lng,
      duration_minutes: Number($('#detourDuration').value) || 60,
      start_time: $('#detourTime').value || undefined
    });

    let html = '';
    if (!data.routing_available) {
      if (data.recommendation === 'no_existing_route') {
        html = `<div class="detour-verdict recommend"><strong>✅ No existing route on this date</strong>${esc(data.message)}</div>`;
      } else {
        html = `<div class="detour-verdict unavailable"><strong>⚠ Routing unavailable</strong>${esc(data.message)}</div>`;
      }
    } else {
      const cls = data.recommendation === 'recommend' ? 'recommend' : (data.recommendation === 'caution' ? 'caution' : 'another_day');
      const title = data.recommendation === 'recommend' ? '✅ Recommended — fits the route'
        : data.recommendation === 'caution' ? '⚠ Over the 10-minute rule'
        : '❌ Too far — schedule another day';
      html = `<div class="detour-verdict ${cls}"><strong>${title}</strong>${esc(data.message)}
        <div class="detour-stats">
          <span>Existing route: <strong>${data.base_route_minutes} min</strong></span>
          <span>With new job: <strong>${data.with_new_minutes} min</strong></span>
          <span>Extra driving: <strong>${data.extra_minutes} min</strong></span>
        </div></div>`;
    }

    if (data.overlaps?.length) {
      html += `<div class="detour-verdict caution" style="margin-top:10px"><strong>⚠ Time conflict</strong>
        This time overlaps with: ${data.overlaps.map(o => `${esc(o.customer_name)} (${esc(o.start_time)}, ${fmtDuration(o.duration_minutes)})`).join(', ')}.
        Consider a different start time.</div>`;
    } else if ($('#detourTime').value) {
      html += `<p class="muted" style="margin-top:8px">No time overlap with existing appointments on this date.</p>`;
    }

    result.innerHTML = html;
  } catch (e) {
    result.innerHTML = `<div class="detour-verdict unavailable"><strong>⚠ Check failed</strong>${esc(e.message)}</div>`;
  }
});

/* ---------------- customers ---------------- */

let custSearchTimer = null;
$('#customerSearch').addEventListener('input', () => {
  clearTimeout(custSearchTimer);
  custSearchTimer = setTimeout(loadCustomers, 300);
});

async function loadCustomers() {
  try {
    const q = $('#customerSearch').value.trim();
    const rows = await API.get('/api/customers' + (q ? '?q=' + encodeURIComponent(q) : ''));
    if (!rows.length) { $('#customerList').innerHTML = '<p class="muted">No customers found.</p>'; return; }

    const jobsByCustomer = {};
    const all = await API.get('/api/appointments');
    all.forEach(a => {
      (jobsByCustomer[a.phone] = jobsByCustomer[a.phone] || []).push(a);
    });

    $('#customerList').innerHTML = rows.map(c => {
      const jobs = (jobsByCustomer[c.phone] || []).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
      return `<div class="customer-item">
        <div class="cn">${esc(c.name)}</div>
        <div class="cp">📞 ${esc(c.phone)}</div>
        <div class="ca">📍 ${esc(c.address)}${c.area ? ' (' + esc(c.area) + ')' : ''}</div>
        ${jobs.length ? `<div class="cj"><strong>Recent jobs:</strong><ul>${jobs.map(j =>
          `<li>${esc(j.date)} — ${esc(j.job_description)} <span class="badge ${STATUS_CLASS[j.status]}">${esc(j.status)}</span></li>`).join('')}</ul></div>` : '<div class="cj muted">No previous jobs recorded.</div>'}
        <div style="margin-top:8px"><button class="btn btn-sm btn-ghost cust-new" data-name="${esc(c.name)}" data-phone="${esc(c.phone)}" data-address="${esc(c.address)}" data-area="${esc(c.area || '')}">+ New appointment</button></div>
      </div>`;
    }).join('');

    $$('.cust-new').forEach(btn => {
      btn.addEventListener('click', () => {
        openAppointmentForm(null, {});
        $('#fName').value = btn.dataset.name;
        $('#fPhone').value = btn.dataset.phone;
        $('#fAddress').value = btn.dataset.address;
        $('#fArea').value = btn.dataset.area;
      });
    });
  } catch (e) { toast(e.message, true); }
}

/* ---------------- init ---------------- */

$('#planDate').value = todayStr();
$('#detourDate').value = todayStr();
$('#mapDate').value = todayStr();
$('#filterDate').value = '';
loadDashboard();
