// Road routing via the public OSRM demo server (no API key required).
// OSRM returns real road-network driving times. The public server is
// best-effort: if it is unreachable we report failure honestly instead
// of inventing numbers.

const OSRM_BASE = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';

async function osrmTable(coordinates) {
  // coordinates: [{lat, lng}, ...] -> durations matrix in minutes
  const coordStr = coordinates.map(c => `${c.lng},${c.lat}`).join(';');
  const url = `${OSRM_BASE}/table/v1/driving/${coordStr}?annotations=duration`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`OSRM table HTTP ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok' || !data.durations) throw new Error(`OSRM error: ${data.code}`);
  return data.durations.map(row => row.map(sec => Math.round(sec / 60)));
}

async function osrmRoute(coordinates) {
  // coordinates: [{lat, lng}, ...] in visit order -> geometry, total time/distance
  const coordStr = coordinates.map(c => `${c.lng},${c.lat}`).join(';');
  const url = `${OSRM_BASE}/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`OSRM route HTTP ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error(`OSRM error: ${data.code}`);
  const r = data.routes[0];
  return {
    durationMinutes: Math.round(r.duration / 60),
    distanceKm: (r.distance / 1000).toFixed(1),
    geometry: r.geometry.coordinates.map(([lng, lat]) => [lat, lng])
  };
}

module.exports = { osrmTable, osrmRoute };
