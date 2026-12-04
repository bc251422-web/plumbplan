// Seeds sample data: appointments around Sepang, Dengkil, Cyberjaya and KL.
// Run with: npm run seed  (safe to re-run; wipes existing data)

const db = require('./db');

db.exec(`DELETE FROM appointments; DELETE FROM customers;`);

function today(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const samples = [
  {
    customer_name: 'Ahmad bin Salleh', phone: '+60 12-345 6789',
    address: 'Jalan Bunga Raya 12, Taman Bunga Raya, 43900 Sepang, Selangor', area: 'Sepang',
    lat: 2.7196, lng: 101.7311,
    job_description: 'Leaking kitchen sink pipe replacement', date: today(0), start_time: '09:00',
    duration_minutes: 90, status: 'Confirmed', notes: 'Bring 1/2 inch PVC piping'
  },
  {
    customer_name: 'Siti Nurhaliza binti Omar', phone: '+60 13-987 6543',
    address: 'Persiaran Cyberpoint, Cyber 12, 63000 Cyberjaya, Selangor', area: 'Cyberjaya',
    lat: 2.9210, lng: 101.6550,
    job_description: 'Clogged bathroom drain, water not flowing', date: today(0), start_time: '11:00',
    duration_minutes: 60, status: 'Confirmed', notes: ''
  },
  {
    customer_name: 'Lim Wei Chong', phone: '+60 16-222 3344',
    address: 'Jalan Pasar, Dengkil, 43800 Selangor', area: 'Dengkil',
    lat: 2.8680, lng: 101.6890,
    job_description: 'Water heater installation in master bathroom', date: today(0), start_time: '14:30',
    duration_minutes: 120, status: 'Pending', notes: 'Customer bought new heater (Panasonic 40L)'
  },
  {
    customer_name: 'Priya Raj', phone: '+60 19-555 6677',
    address: 'Jalan Ampang Hilir, 55000 Kuala Lumpur', area: 'Kuala Lumpur',
    lat: 3.1580, lng: 101.7390,
    job_description: 'Toilet cistern keeps running, replace flush valve', date: today(0), start_time: '17:00',
    duration_minutes: 60, status: 'Pending', notes: ''
  },
  {
    customer_name: 'Tan Mei Ling', phone: '+60 11-444 8899',
    address: 'Jalan BS 7/1, Bukit Jalil, 57000 Kuala Lumpur', area: 'Kuala Lumpur',
    lat: 3.0550, lng: 101.6920,
    job_description: 'Kitchen tap replacement (mixer tap)', date: today(1), start_time: '10:00',
    duration_minutes: 60, status: 'Confirmed', notes: ''
  },
  {
    customer_name: 'Ahmad bin Salleh', phone: '+60 12-345 6789',
    address: 'Jalan Bunga Raya 12, Taman Bunga Raya, 43900 Sepang, Selangor', area: 'Sepang',
    lat: 2.7196, lng: 101.7311,
    job_description: 'Follow-up: check new pipe installation under sink', date: today(2), start_time: '09:30',
    duration_minutes: 30, status: 'Pending', notes: 'Warranty check from previous job'
  },
  {
    customer_name: 'Rosnah binti Hassan', phone: '+60 14-777 1234',
    address: 'Taman Sepang Jaya, 43900 Sepang, Selangor', area: 'Sepang',
    lat: 2.7305, lng: 101.7080,
    job_description: 'Outdoor tap leaking at garden wall', date: today(1), start_time: '14:00',
    duration_minutes: 45, status: 'Pending', notes: ''
  }
];

const stmt = db.prepare(`
  INSERT INTO appointments (customer_id, customer_name, phone, address, area, lat, lng, job_description, date, start_time, duration_minutes, status, notes)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
`);

const cust = db.prepare(`INSERT INTO customers (name, phone, address, area, lat, lng) VALUES (?,?,?,?,?,?)`);
for (const s of samples) {
  cust.run(s.customer_name, s.phone, s.address, s.area, s.lat, s.lng);
  stmt.run(null, s.customer_name, s.phone, s.address, s.area, s.lat, s.lng, s.job_description, s.date, s.start_time, s.duration_minutes, s.status, s.notes);
}

console.log(`Seeded ${samples.length} appointments and ${db.prepare('SELECT COUNT(*) c FROM customers').get().c} customers.`);
