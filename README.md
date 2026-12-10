# TRAFFIX

TRAFFIX is a local-first traffic observation and intersection engineering
platform. The monorepo contains two web applications, a shared FastAPI API,
and a file-backed SQLite database.

## Applications

- `apps/monitor-web` — MONITOR, the first product workflow to build.
- `apps/engineer-web` — ENGINEER, scaffolded while MONITOR is developed.
- `backend` — shared FastAPI service.
- `storage/traffix.db` — local SQLite database, created automatically.

Zimbabwe is the initial project base. MONITOR defaults new surveys to Harare,
Zimbabwe, and displays survey times in the `Africa/Harare` time zone. The
location stays editable for surveys elsewhere in Zimbabwe or other regions.

## Run locally

Requirements: Node.js 20.19+ or 22.12+ and Python 3.10+.

1. Install JavaScript dependencies: `npm install`
2. Start the backend from the repository root:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r backend\requirements.txt
   uvicorn backend.app.main:app --reload --host 0.0.0.0 --port 8000
   ```

3. In another terminal, start MONITOR: `npm run dev:monitor`
4. Or start ENGINEER separately: `npm run dev:engineer`

The SQLite database is created at `storage/traffix.db` on first API startup.
To use a different database URL, set the `DATABASE_URL` environment variable
before starting the backend. For example:

```powershell
$env:DATABASE_URL = "sqlite:///./storage/local-test.db"
```

The web apps proxy `/api` requests to the local backend. MONITOR runs on port
5173 and ENGINEER on port 5174. Vite binds to the local network so an Android
device can open the laptop's address on the same Wi-Fi network.

MONITOR now supports local survey creation, phone camera preview/recording in
secure browser contexts, video upload (up to 500 MB), and persistent analysis
job status. Recordings are stored under `storage/raw-videos` by default; set
`TRAFFIX_DATA_DIR` to move them elsewhere. Camera access generally requires
HTTPS or localhost, so on local-network HTTP use the phone camera app and upload
the recorded clip.

The optional video-analysis adapter uses Ultralytics YOLO and Supervision
ByteTrack. Install it with `pip install -r backend\requirements-vision.txt` in a
supported Python environment, then either set `TRAFFIX_MODEL_PATH` to a local
YOLO weights file or copy one into `storage/models` (the first `.pt`, `.onnx`,
`.engine` or `.torchscript` file there is used). TRAFFIX does not download
weights automatically. MONITOR's Overview and ENGINEER's Model registry show
whether the model and its dependencies are ready (`GET /api/models/vision`).

Analysis samples frames, keeps only road-user classes (people, bicycles, cars,
motorcycles, buses, trucks, and minibus/kombi/van/taxi classes from custom
models), and ignores tracks that last only a frame or two. It reports progress
while running, counts by class with mean confidence, and a timeline of arrivals.
Tune it with these optional environment variables:

| Variable | Default | Effect |
| --- | --- | --- |
| `TRAFFIX_CONFIDENCE` | `0.35` | Minimum detection confidence (0.05–0.95) |
| `TRAFFIX_ANALYSIS_FPS` | `10` | Frames analyzed per second of video |
| `TRAFFIX_MIN_TRACK_FRAMES` | `3` | Analyzed frames a track needs before it is counted |
| `TRAFFIX_IMAGE_SIZE` | `960` | Model input size in pixels |

Results are unique tracked objects only; they are not validated traffic counts,
turning movements, or engineering results. Jobs still running when the API
stops are marked failed on the next start so they can be retried.

Recordings can be played back and deleted from a survey in MONITOR
(`GET /api/videos/{id}/file`, `DELETE /api/videos/{id}`,
`DELETE /api/surveys/{id}`). Deleting removes the stored video file.

Backend checks:

- `GET /api/health` checks that the API process is responding.
- `GET /api/ready` checks connectivity to SQLite and returns HTTP 503 if the
  database is unavailable.
- `pip install -r backend\requirements-dev.txt` and
  `python -m pytest backend\tests` run the focused MONITOR API tests.

## Build checks

- `npm run build` builds both web applications.
- `npm run lint` lints both web applications.

ENGINEER simulation, SUMO export, and the engineering survey package remain
future work; no current UI claims these are implemented.
