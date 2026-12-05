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
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Date arithmetic in LOCAL time — never through toISOString (UTC), which
// off-by-ones anything after ~4pm at UTC+8.
function addDaysLocal(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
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
         <div class="contact-line">${phoneLink(d.next)}</div>
         <div class="area">${addressLink(d.next)}</div></div>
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

// Clickable address link to a Google Maps search for the exact saved address.
// Returns plain text ('Address not provided') when there is no usable address.
function addressLink(a) {
  const addr = (a.address || '').trim();
  if (!addr) return '<span class="muted">Address not provided</span>';
  const href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  const label = a.area ? `${esc(a.area)} · ` : '';
  return `<a class="addr-link" href="${href}" target="_blank" rel="noopener" title="Open in Google Maps">📍 ${label}${esc(addr)}</a>`;
}

// Clickable phone link (tel:). The dial string keeps only digits, a leading +,
// and converts a Malaysian domestic 01-prefix to +60 so tel: works reliably;
// the DISPLAYED text is always the number exactly as saved, unchanged.
function phoneLink(a) {
  const raw = (a.phone || '').trim();
  if (!raw) return '<span class="muted">Phone number not provided</span>';
  let dial = raw.replace(/[^\d+]/g, ''); // strip spaces, dashes, brackets — keep digits and +
  if (/^60\d{9,10}$/.test(dial)) dial = '+' + dial;      // 60123456789 -> +60123456789
  if (/^0\d{8,11}$/.test(dial)) dial = '+60' + dial.slice(1); // 0123456789 -> +60123456789
  return `<a class="phone-link" href="tel:${dial}" title="Call ${esc(raw)}">📞 ${esc(raw)}</a>`;
}

function apptRow(a) {
  const mediaBadge = a.attachment_count ? `<button class="btn btn-sm btn-ghost act-media" title="View photos/videos">📎 ${a.attachment_count}</button>` : '';
  return `<div class="appt-item" data-id="${a.id}" data-status="${esc(a.status)}">
    <div class="appt-time">${esc(a.start_time)}<span class="dur">${fmtDuration(a.duration_minutes)}</span></div>
    <div class="appt-main">
      <span class="name">${esc(a.customer_name)}</span> <span class="badge ${STATUS_CLASS[a.status]}">${esc(a.status)}</span>
      <div class="desc">${esc(a.job_description)}</div>
      <div class="contact-line">${phoneLink(a)}</div>
      <div class="area">${addressLink(a)}</div>
    </div>
    <div class="appt-actions">
      ${mediaBadge}
      <button class="btn btn-sm btn-ghost act-edit">Edit</button>
      <button class="btn btn-sm btn-ghost act-status" title="Pending → Confirmed → In Progress → Completed">Status</button>
      <button class="btn btn-sm btn-danger act-del">Delete</button>
    </div>
    <div class="appt-media" data-id="${a.id}" hidden></div>
  </div>`;
}

function bindApptActions() {
  $$('.appt-item').forEach(item => {
    const id = item.dataset.id;
    item.querySelector('.act-edit')?.addEventListener('click', () => openAppointmentForm(Number(id)));
    item.querySelector('.act-del')?.addEventListener('click', () => deleteAppointment(Number(id)));
    item.querySelector('.act-status')?.addEventListener('click', () => cycleStatus(Number(id), item));
    item.querySelector('.act-media')?.addEventListener('click', () => toggleApptMedia(item, Number(id)));
  });
}

/* ---------------- attachments: display in rows ---------------- */

async function toggleApptMedia(item, apptId) {
  const box = item.querySelector('.appt-media');
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const files = await API.get(`/api/appointments/${apptId}/attachments`);
    box.innerHTML = files.length ? renderMediaStrip(files, apptId) : '<p class="muted">No attachments.</p>';
    bindMediaStrip(box, apptId);
  } catch (e) {
    box.innerHTML = `<p class="muted">Failed to load attachments: ${esc(e.message)}</p>`;
  }
}

function renderMediaStrip(files, apptId) {
  return `<div class="media-strip">${files.map(f => {
    if (f.kind === 'photo') {
      return `<div class="media-thumb" data-url="${esc(f.url)}" data-kind="photo" data-name="${esc(f.original_name)}">
        <img src="${esc(f.url)}" alt="${esc(f.original_name)}" loading="lazy">
      </div>`;
    }
    return `<div class="media-thumb video" data-url="${esc(f.url)}" data-kind="video" data-name="${esc(f.original_name)}">
      <video src="${esc(f.url)}" preload="metadata" muted></video>
      <span class="video-play">▶</span>
    </div>`;
  }).join('')}</div>`;
}

function bindMediaStrip(box, apptId) {
  box.querySelectorAll('.media-thumb').forEach(el => {
    el.addEventListener('click', () => openLightbox(el.dataset.url, el.dataset.kind, el.dataset.name));
  });
}

/* ---------------- lightbox ---------------- */

function openLightbox(url, kind, name) {
  const content = $('#lightboxContent');
  content.innerHTML = kind === 'video'
    ? `<video src="${esc(url)}" controls autoplay playsinline></video><p class="muted">${esc(name)}</p>`
    : `<img src="${esc(url)}" alt="${esc(name)}"><p class="muted">${esc(name)}</p>`;
  $('#lightbox').classList.add('open');
}
$('#lightboxClose').addEventListener('click', () => {
  $('#lightbox').classList.remove('open');
  $('#lightboxContent').innerHTML = '';
});
$('#lightbox').addEventListener('click', (e) => {
  if (e.target === $('#lightbox')) {
    $('#lightbox').classList.remove('open');
    $('#lightboxContent').innerHTML = '';
  }
});

async function cycleStatus(id, item) {
  const current = item.dataset.status || 'Pending';
  const flow = {
    'Pending': 'Confirmed',
    'Confirmed': 'In Progress',
    'In Progress': 'Completed',
    'Completed': null,       // completed jobs stay completed
    'Cancelled': 'Pending'   // reactivating a cancelled job is a deliberate act
  };
  const next = flow[current] === undefined ? 'Pending' : flow[current];
  if (!next) { toast('Job already completed'); return; }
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

const MEDIA_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'];
const MEDIA_LIMITS = { photo: 10 * 1024 * 1024, video: 100 * 1024 * 1024 };
let mediaQueue = [];        // File objects chosen but not yet uploaded
let existingMedia = [];     // attachments already saved to this appointment

function openAppointmentForm(id = null, preset = {}) {
  pendingGeocode = null;
  mediaQueue = [];
  existingMedia = [];
  $('#formError').classList.remove('show');
  $('#fGeoResults').innerHTML = '';
  $('#fMediaPreview').innerHTML = '';
  $('#fMediaQueue').innerHTML = '';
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
      // load existing attachments for management (they are NOT re-uploaded on save)
      API.get(`/api/appointments/${a.id}/attachments`).then(files => {
        existingMedia = files;
        renderFormMedia();
      }).catch(() => {});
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

// ----- media picking (gallery / files) and camera -----
$('#btnPickMedia').addEventListener('click', () => $('#fMediaInput').click());
$('#btnTakePhoto').addEventListener('click', () => $('#fCameraInput').click());

function queueMediaFiles(fileList) {
  const errs = [];
  for (const f of fileList) {
    const isPhoto = f.type.startsWith('image/');
    const isVideo = f.type === 'video/mp4' || f.type === 'video/quicktime';
    if (!MEDIA_TYPES.includes(f.type)) { errs.push(`${f.name}: unsupported type`); continue; }
    const limit = isPhoto ? MEDIA_LIMITS.photo : MEDIA_LIMITS.video;
    if (f.size > limit) { errs.push(`${f.name}: too large (${(f.size / 1048576).toFixed(1)} MB, max ${isPhoto ? 10 : 100} MB)`); continue; }
    mediaQueue.push(f);
  }
  if (errs.length) toast(errs.join('; '), true);
  renderFormMedia();
}

$('#fMediaInput').addEventListener('change', (e) => { queueMediaFiles(e.target.files); e.target.value = ''; });
$('#fCameraInput').addEventListener('change', (e) => { queueMediaFiles(e.target.files); e.target.value = ''; });

function renderFormMedia() {
  // existing attachments (saved server-side) with remove buttons
  $('#fMediaPreview').innerHTML = existingMedia.length
    ? `<p class="muted">Already uploaded:</p><div class="media-strip">` + existingMedia.map(f =>
      f.kind === 'photo'
        ? `<div class="media-thumb"><img src="${esc(f.url)}" alt="${esc(f.original_name)}"><button class="media-remove" data-id="${f.id}" title="Remove">✕</button></div>`
        : `<div class="media-thumb video"><video src="${esc(f.url)}" preload="metadata" muted></video><span class="video-play">▶</span><button class="media-remove" data-id="${f.id}" title="Remove">✕</button></div>`
    ).join('') + '</div>'
    : '';

  // new files queued for upload
  $('#fMediaQueue').innerHTML = mediaQueue.length
    ? `<p class="muted">To upload on save (${mediaQueue.length}):</p><div class="media-strip">` + mediaQueue.map((f, i) =>
      f.type.startsWith('image/')
        ? `<div class="media-thumb"><img src="${URL.createObjectURL(f)}" alt="${esc(f.name)}"><button class="media-unqueue" data-i="${i}" title="Remove">✕</button></div>`
        : `<div class="media-thumb video"><video src="${URL.createObjectURL(f)}" preload="metadata" muted></video><span class="video-play">▶</span><button class="media-unqueue" data-i="${i}" title="Remove">✕</button></div>`
    ).join('') + '</div>'
    : '';

  // remove an already-saved attachment (immediate server delete)
  $$('#fMediaPreview .media-remove').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.id);
      if (!confirm('Remove this attachment?')) return;
      try {
        await API.del(`/api/attachments/${id}`);
        existingMedia = existingMedia.filter(f => f.id !== id);
        renderFormMedia();
        toast('Attachment removed');
      } catch (err) { toast(err.message, true); }
    });
  });
  // unqueue a not-yet-uploaded file (local only)
  $$('#fMediaQueue .media-unqueue').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      mediaQueue.splice(Number(btn.dataset.i), 1);
      renderFormMedia();
    });
  });
  // click existing/new previews to view larger
  $$('#fMediaPreview .media-thumb, #fMediaQueue .media-thumb').forEach(el => {
    const img = el.querySelector('img');
    const vid = el.querySelector('video');
    if (img) el.addEventListener('click', () => openLightbox(img.src, 'photo', img.alt));
    else if (vid) el.addEventListener('click', () => openLightbox(vid.src, 'video', ''));
  });
}

// upload queued files to an appointment
async function uploadMediaFor(apptId) {
  if (!mediaQueue.length) return [];
  const saved = [];
  const errors = [];
  // upload one by one so a failure doesn't lose the rest
  for (const f of mediaQueue) {
    const fd = new FormData();
    fd.append('file0', f, f.name);
    try {
      const res = await fetch(`/api/appointments/${apptId}/attachments`, { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errors.push(data.error || `upload failed (${res.status})`);
      } else if (data.errors?.length) {
        errors.push(...data.errors);
      } else if (data.saved?.length) {
        saved.push(...data.saved);
      }
    } catch (e) {
      errors.push(`${f.name}: ${e.message}`);
    }
  }
  if (errors.length) toast('Some files failed: ' + errors.join('; '), true);
  return saved;
}

$('#apptForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#formError');
  err.classList.remove('show');
  const btn = $('#apptForm button[type=submit]');
  if (mediaQueue.length) { btn.disabled = true; btn.textContent = `Saving (uploading ${mediaQueue.length} file(s))…`; }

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
    let apptId = id;
    if (id) {
      await API.put(`/api/appointments/${id}`, body);
      toast('Appointment updated');
    } else {
      const created = await API.post('/api/appointments', body);
      apptId = created.id;
      toast('Appointment saved');
    }
    if (mediaQueue.length) {
      await uploadMediaFor(apptId);
      mediaQueue = [];
    }
    btn.disabled = false;
    btn.textContent = 'Save';
    $('#modalBackdrop').classList.remove('open');
    refreshAll();
  } catch (e2) {
    btn.disabled = false;
    btn.textContent = 'Save';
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
  const [y, m, d] = cal.date.split('-').map(Number);
  const dLocal = new Date(y, m - 1, d);
  if (cal.view === 'day') return dLocal.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const ws = new Date(...cal.weekStart.split('-').map((v, i) => i === 1 ? Number(v) - 1 : Number(v)));
  const we = new Date(ws); we.setDate(we.getDate() + 6);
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
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = (dt.getDay() + 6) % 7; // Monday = 0
  dt.setDate(dt.getDate() - day);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}

function addDays(dateStr, n) {
  return addDaysLocal(dateStr, n);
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
    const [y, m, d] = ds.split('-').map(Number);
    const dLocal = new Date(y, m - 1, d);
    html += `<div class="cal-week-col"><div class="wd">${weekDays[i]}<div class="d">${dLocal.getDate()}</div></div>`;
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
$('#btnPlanRoute').addEventListener('click', showPlannerSuggest);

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
        switchPage('map');
        loadMap();
      });
    });
  } catch (e) {
    $('#planStatus').textContent = '';
    toast(e.message, true);
  }
}

function switchPage(page) {
  $$('.nav-link').forEach(l => l.classList.toggle('active', l.dataset.page === page));
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
}

// Suggested visiting sequence with road travel legs; apply only on explicit approval.
async function showPlannerSuggest() {
  const date = $('#planDate').value;
  if (!date) { toast('Pick a date first', true); return; }
  $('#planStatus').textContent = 'Calculating best sequence…';
  try {
    const plan = await API.post('/api/plan/suggest', { date });
    $('#planStatus').textContent = '';

    let html = `<div class="card suggest-card"><h2>Suggested route for ${esc(date)}</h2>`;

    if (plan.routing_available) {
      html += `<div class="suggest-summary">
        <span>Current order: <strong>${plan.current_minutes} min</strong> driving</span>
        <span>Suggested order: <strong>${plan.suggested_minutes} min</strong> driving</span>
        <span class="${plan.saves_minutes > 0 ? 'save' : ''}">${plan.saves_minutes > 0 ? 'Saves ' + plan.saves_minutes + ' min' : 'No saving'}</span>
      </div>`;

      html += '<ol class="suggest-list">';
      plan.suggested_order.forEach((a, i) => {
        const leg = plan.legs?.find(l => l.from === a.customer_name);
        html += `<li class="suggest-item">
          <span class="suggest-n">${i + 1}</span>
          <span class="suggest-time">${esc(a.start_time)}</span>
          <span class="suggest-main"><strong>${esc(a.customer_name)}</strong> — ${esc(a.job_description)}<br>
          <span class="muted">📍 ${esc(a.area || '')} · job ${fmtDuration(a.duration_minutes)}</span></span>
          <span class="badge ${STATUS_CLASS[a.status]}">${esc(a.status)}</span>
          <span class="suggest-controls">
            <button class="btn btn-sm btn-ghost sug-up" data-id="${a.id}" title="Move up">▲</button>
            <button class="btn btn-sm btn-ghost sug-down" data-id="${a.id}" title="Move down">▼</button>
          </span>
        </li>`;
        if (i < plan.suggested_order.length - 1) {
          const next = plan.suggested_order[i + 1];
          const legInfo = plan.legs?.find(l => l.from === a.customer_name && l.to === next.customer_name);
          html += `<div class="suggest-leg">🚗 ${legInfo ? legInfo.travel_minutes + ' min drive' : 'travel time unknown'}</div>`;
        }
      });
      html += '</ol>';
      html += `<div class="suggest-actions">
        <button class="btn btn-primary" id="btnApplyOrder">✓ Apply this order</button>
        <button class="btn btn-ghost" id="btnRejectOrder">✗ Keep current order</button>
      </div>
      <p class="muted" style="margin-top:10px">Applying the order only saves the visiting sequence for the map. Appointment start times are never changed automatically.</p>`;

      if (plan.clashes?.overlaps?.length) {
        html += `<div class="detour-verdict caution"><strong>⚠ Overlapping appointments</strong>${plan.clashes.overlaps.map(o =>
          `${esc(o.a.customer_name)} (${esc(o.a.start_time)}) and ${esc(o.b.customer_name)} (${esc(o.b.start_time)})`).join('; ')}</div>`;
      }
      if (plan.clashes?.tight_gaps?.length) {
        html += `<div class="detour-verdict caution"><strong>⚠ Not enough travel time</strong>${plan.clashes.tight_gaps.map(g =>
          `After ${esc(g.after)}: only ${g.gap_minutes} min free but ${g.travel_minutes} min drive to ${esc(g.before)}`).join('; ')}</div>`;
      }
      if (plan.clashes && !plan.clashes.routing_available && !plan.clashes.tight_gaps.length) {
        html += '<p class="muted">Travel-time check unavailable for this date.</p>';
      }
    } else {
      html += `<p class="muted">${esc(plan.note || 'Routing unavailable.')}</p>`;
      if (plan.clashes?.overlaps?.length) {
        html += `<div class="detour-verdict caution"><strong>⚠ Overlapping appointments</strong>${plan.clashes.overlaps.map(o =>
          `${esc(o.a.customer_name)} (${esc(o.a.start_time)}) and ${esc(o.b.customer_name)} (${esc(o.b.start_time)})`).join('; ')}</div>`;
      }
    }

    if (plan.unlocated?.length) {
      html += `<p class="muted">${plan.unlocated.length} appointment(s) without a map pin were not included.</p>`;
    }
    html += `<p class="muted" style="margin-top:8px">View on the <a href="#" class="goto-map">Map page</a>.</p></div>`;

    $('#plannerResults').innerHTML = html;
    bindSuggestControls(plan, date);
  } catch (e) {
    $('#planStatus').textContent = '';
    toast(e.message, true);
  }
}

function bindSuggestControls(plan, date) {
  // manual reorder: swap in the local copy, re-render
  const order = [...(plan.suggested_order || [])];
  const reorder = async () => {
    $$('.suggest-item').forEach((el, i) => {
      el.querySelector('.suggest-n').textContent = i + 1;
    });
    // refresh leg labels after reorder is approximate until recalculated; keep simple
  };
  $$('.sug-up').forEach(btn => btn.addEventListener('click', () => {
    const idx = order.findIndex(a => a.id === Number(btn.dataset.id));
    if (idx > 0) {
      [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
      rerenderSuggestList(order, plan);
    }
  }));
  $$('.sug-down').forEach(btn => btn.addEventListener('click', () => {
    const idx = order.findIndex(a => a.id === Number(btn.dataset.id));
    if (idx >= 0 && idx < order.length - 1) {
      [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
      rerenderSuggestList(order, plan);
    }
  }));

  $('#btnApplyOrder')?.addEventListener('click', async () => {
    try {
      await API.post('/api/plan/apply-order', { date, ids: order.map(a => a.id) });
      toast('Route order applied. Start times untouched.');
      showPlannerSuggest();
    } catch (e) { toast(e.message, true); }
  });
  $('#btnRejectOrder')?.addEventListener('click', () => {
    $('#plannerResults').innerHTML = '';
    toast('Suggestion dismissed — nothing changed');
  });

  $('.goto-map')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchPage('map');
    $('#mapDate').value = date;
    loadMap();
  });
}

function rerenderSuggestList(order, plan) {
  const list = $('.suggest-list');
  if (!list) return;
  let html = '';
  order.forEach((a, i) => {
    html += `<li class="suggest-item">
      <span class="suggest-n">${i + 1}</span>
      <span class="suggest-time">${esc(a.start_time)}</span>
      <span class="suggest-main"><strong>${esc(a.customer_name)}</strong> — ${esc(a.job_description)}<br>
      <span class="muted">📍 ${esc(a.area || '')} · job ${fmtDuration(a.duration_minutes)}</span></span>
      <span class="badge ${STATUS_CLASS[a.status]}">${esc(a.status)}</span>
      <span class="suggest-controls">
        <button class="btn btn-sm btn-ghost sug-up" data-id="${a.id}" title="Move up">▲</button>
        <button class="btn btn-sm btn-ghost sug-down" data-id="${a.id}" title="Move down">▼</button>
      </span>
    </li>`;
    if (i < order.length - 1) {
      html += `<div class="suggest-leg muted">travel time recalculated on apply</div>`;
    }
  });
  list.innerHTML = html;
  // rebind on the fresh DOM; order is the live array, swaps mutate it in place
  $$('.sug-up').forEach(btn => btn.addEventListener('click', () => {
    const idx = order.findIndex(a => a.id === Number(btn.dataset.id));
    if (idx > 0) { [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]]; rerenderSuggestList(order, plan); }
  }));
  $$('.sug-down').forEach(btn => btn.addEventListener('click', () => {
    const idx = order.findIndex(a => a.id === Number(btn.dataset.id));
    if (idx >= 0 && idx < order.length - 1) { [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]]; rerenderSuggestList(order, plan); }
  }));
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
      start_time: $('#detourTime').value || undefined,
      customer_name: $('#detourName').value.trim() || undefined
    });

    let html = '';
    if (!data.routing_available) {
      if (data.recommendation === 'no_existing_route') {
        html = `<div class="detour-verdict recommend"><strong>✅ No existing route on this date</strong>${esc(data.message)}</div>`;
      } else if (data.recommendation === 'schedule_conflict') {
        html = `<div class="detour-verdict caution"><strong>⚠ Time problem</strong>${esc(data.message)}</div>`;
      } else {
        html = `<div class="detour-verdict unavailable"><strong>⚠ Routing unavailable</strong>${esc(data.message)}</div>`;
      }
    } else {
      const cls = data.recommendation === 'recommend' ? 'recommend'
        : data.recommendation === 'schedule_conflict' ? 'caution'
        : data.recommendation === 'caution' ? 'caution' : 'another_day';
      const title = data.recommendation === 'recommend' ? '✅ Recommended — fits the route'
        : data.recommendation === 'schedule_conflict' ? '⚠ Fits the route, but the time does not work'
        : data.recommendation === 'caution' ? '⚠ Over the 10-minute rule'
        : '❌ Too far — schedule another day';
      html = `<div class="detour-verdict ${cls}"><strong>${title}</strong>${esc(data.message)}
        <div class="detour-stats">
          <span>Existing route: <strong>${data.base_route_minutes} min</strong></span>
          <span>With new job: <strong>${data.with_new_minutes} min</strong></span>
          <span>Extra driving: <strong>${data.extra_minutes} min</strong></span>
        </div></div>`;
    }

    if (data.clashes?.overlaps?.length) {
      html += `<div class="detour-verdict caution" style="margin-top:10px"><strong>⚠ Overlaps an existing booking</strong>
        ${data.clashes.overlaps.map(o => `${esc(o.b.customer_name)} (${esc(o.b.start_time)}, ${fmtDuration(o.b.duration_minutes)})`).join(', ')}. Pick a different start time.</div>`;
    }
    if (data.clashes?.tight_gaps?.length) {
      html += `<div class="detour-verdict caution" style="margin-top:10px"><strong>⚠ Not enough travel time</strong>
        ${data.clashes.tight_gaps.map(g => `Only ${g.gap_minutes} min free between jobs but ${g.travel_minutes} min needed to drive there`).join('; ')}.</div>`;
    }
    if (!data.clashes?.overlaps?.length && !data.clashes?.tight_gaps?.length && $('#detourTime').value) {
      html += `<p class="muted" style="margin-top:8px">✓ No time clash, including travel time between jobs.</p>`;
    }

    // decision buttons: create the appointment here (approved) or dismiss (rejected)
    if (data.recommendation === 'recommend' && !data.clashes?.overlaps?.length && !data.clashes?.tight_gaps?.length) {
      html += `<div class="suggest-actions" style="margin-top:12px">
        <button class="btn btn-primary" id="btnDetourAccept">✓ Save this appointment</button>
        <button class="btn btn-ghost" id="btnDetourReject">✗ Not now</button>
      </div>`;
    }

    result.innerHTML = html;

    $('#btnDetourAccept')?.addEventListener('click', () => {
      openAppointmentForm(null, { date });
      $('#fName').value = $('#detourName').value.trim();
      $('#fAddress').value = detourGeocode.label;
      if (pendingGeocode === null) pendingGeocode = detourGeocode;
      $('#fGeoResults').innerHTML = `<div class="geo-result" style="background:var(--blue-light)">📍 Pinned: ${esc(detourGeocode.label)}</div>`;
      if ($('#detourTime').value) $('#fTime').value = $('#detourTime').value;
      $('#fDuration').value = Number($('#detourDuration').value) || 60;
      toast('Details copied — please add the phone number and job description, then save');
    });
    $('#btnDetourReject')?.addEventListener('click', () => {
      result.innerHTML = '';
      toast('Suggestion rejected — nothing saved');
    });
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
