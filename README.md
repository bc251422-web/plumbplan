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

## Cloud deployment (Render) — permanent public URL

The repository contains `render.yaml`, so deployment is a few clicks and needs **no
domain purchase** — Render provides a free `*.onrender.com` HTTPS URL you can bookmark:

1. Go to https://render.com and sign up (free).
2. New → Web Service → connect the GitHub repo `bc251422-web/plumbplan`.
3. Render reads `render.yaml`: Node runtime, `server/` root, `npm install` build,
   `npm start` run, `TZ=Asia/Kuala_Lumpur`, SQLite on a 1 GB persistent disk.
4. Deploy. You get a URL like `https://plumbplan-xxxx.onrender.com` (customisable in
   Settings → the subdomain part). It works from any phone or computer, and your
   own PC does not need to stay on.

The free tier sleeps the service after ~15 minutes without traffic; the first request
afterwards takes ~30–60 s to wake it. Subsequent use is normal. A persistent disk on
the free plan keeps the SQLite database across restarts and redeploys.

To load the local sample data on the cloud instance, run the seed script once in the
Render shell (`npm run seed`) — or just add real appointments through the UI.

## Persistence

- Local runs: SQLite file lives in `server/plumbplan.db` (git-ignored).
- Render: `PLUMBPLAN_DB=/data/plumbplan.db` on a persistent disk survives redeploys.

## Photo / video attachments

Appointments can carry photos and videos (JPG, JPEG, PNG, WEBP up to **10 MB**;
MP4, MOV up to **100 MB**; multiple files per appointment).

- **Storage**: files are saved to `server/uploads/` (configurable via
  `PLUMBPLAN_UPLOADS`), stored under server-generated random names — never
  names derived from user input. Metadata (appointment ID, original name, MIME
  type, size, kind) lives in the `attachments` SQLite table. Large video files
  are stored on disk, **not** inside the database.
- On Render, set `PLUMBPLAN_UPLOADS=/data/uploads` so media lands on the
  persistent disk and survives redeploys.
- Uploaded files are public to anyone with the link (random 128-bit IDs make
  guessing impractical). If you later need per-user access control, put the app
  behind authentication.
- **Storage limits**: local disk is yours; on Render's free tier the persistent
  disk is 1 GB total (shared with the database). ~10,000 phone photos or a few
  hours of compressed video. Exceeding it requires a paid plan (from ~US$1/GB
  per month). No cloud storage credentials are involved in either case.
