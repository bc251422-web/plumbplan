# PlumbPlan

A simple appointment and route planner for an independent plumber working in and around
Sepang, Dengkil, Cyberjaya and Kuala Lumpur, Malaysia.

## What it does

- **Dashboard** — today's jobs, pending/confirmed/completed counts, next appointment, upcoming jobs.
- **Appointments** — full add/edit/view/delete with status (Pending, Confirmed, In Progress, Completed, Cancelled).
- **Calendar** — day and week views with overlap warnings.
- **Smart Planner** — groups a day's jobs into nearby areas and shows the road route.
- **10-Minute Detour Check** — checks whether a *new* job can be squeezed into an existing
  day's route with **≤ 10 minutes of extra driving** (extra time compared with the existing
  route, not the distance between two stops). Warns above 10 minutes and suggests another
  day when the location is far. Also checks time conflicts including job duration.
- **Customers** — saved customer database, searchable, reuse details for new appointments.
- **Map** — interactive map with numbered markers and the day's driving route; each marker
  links to Google Maps directions.

## Tech stack

- **Backend**: Node.js + Express, data stored in SQLite (`better-sqlite3`) so everything
  survives restarts and refreshes.
- **Frontend**: plain HTML/CSS/JS with Leaflet (OpenStreetMap tiles).
- **Routing**: [OSRM](https://router.project-osrm.org) public road-routing server — real
  road-network driving times, no API key needed.
- **Geocoding**: [Nominatim](https://nominatim.openstreetmap.org) — free, no key.

If the routing or geocoding services are unreachable, the app says so clearly and never
displays made-up numbers.

## Run locally

```bash
cd server
npm install
npm run seed     # optional: sample data in Sepang, Dengkil, Cyberjaya, KL
npm start
```

Then open http://localhost:3000.

## Environment variables (all optional)

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | HTTP port | 3000 |
| `PLUMBPLAN_DB` | SQLite file path | `server/plumbplan.db` |
| `OSRM_BASE_URL` | Road routing server | `https://router.project-osrm.org` |
| `NOMINATIM_URL` | Geocoding server | `https://nominatim.openstreetmap.org` |

No API keys are required for the default public services. To use commercial routing
(e.g. Google, HERE), set `OSRM_BASE_URL`/`NOMINATIM_URL` to a compatible endpoint and keep
keys in environment variables — never in the code.

## Data notes

- The 10-minute detour rule measures **additional driving time versus the existing route**,
  calculated by trying the new job at every position in the day's order and picking the best.
- Confirmed appointment times are never changed automatically; the planner only suggests.
- `server/plumbplan.db` is a data file and is git-ignored.
