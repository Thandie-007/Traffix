# TRAFFIX

TRAFFIX is a local-first traffic observation and intersection engineering
platform. Field teams record intersections with **MONITOR**; engineers turn that
footage into datasets, design alternatives, simulations and reports with
**ENGINEER**. Both apps share one FastAPI backend and one database. By default
everything runs on one machine and nothing is sent to a cloud service.

Zimbabwe is the initial project base: new surveys default to Harare, Zimbabwe,
and times are shown in the `Africa/Harare` time zone. Locations stay editable
for surveys anywhere else.

## Quick start

Requirements: Node.js 20.19+ (or 22.12+) and Python 3.10+.

```powershell
npm install
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
npm run dev:all
```

`npm run dev:all` (or just `npm run dev`) starts all four services in one
terminal, with each line of output labelled `api`, `landing`, `monitor` or
`engineer`:

| Service | URL |
| --- | --- |
| API | http://localhost:8000/api/health |
| Landing site (start here) | http://localhost:5175 |
| MONITOR | http://localhost:5173 |
| ENGINEER | http://localhost:5174 |

Press **Ctrl+C** once to stop them all. If any service fails to start, the
others are stopped too, so you never end up with half the system running.
The script uses the Python in `.venv` automatically; without a `.venv` it falls
back to `python` on your PATH.

To run services on their own:

| Command | Starts |
| --- | --- |
| `npm run dev:api` | API only (port 8000, reloads on backend changes) |
| `npm run dev:landing` | Landing site only (port 5175) |
| `npm run dev:monitor` | MONITOR only (port 5173) |
| `npm run dev:engineer` | ENGINEER only (port 5174) |

All three web apps forward `/api` requests to the API on port 8000, so the API
must be running for any of them to work.

The landing site is the front door: it introduces both apps and has **Join us**
(the registration wizard) and **Sign in**. After signing in, each person is sent
to the app for their role: field monitors to MONITOR, everyone else to
ENGINEER. Signing out of either app returns to the landing site.

### Using a phone on the same Wi-Fi

MONITOR and ENGINEER listen on the local network. Vite prints a `Network:`
address for each app when it starts (for example `http://192.168.1.240:5173`);
open that address on a phone connected to the same Wi-Fi. The API itself only
listens on the laptop and is reached through the app.

Browsers only allow live camera access over HTTPS or on `localhost`. On a phone
over plain local-network HTTP, record with the phone's camera app and upload the
clip in MONITOR › Capture instead.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/landing-web` | Landing site: introduces both apps, Join us and Sign in, sends people to their app |
| `apps/monitor-web` | MONITOR: React + Vite app for surveys, capture and video analysis |
| `apps/engineer-web` | ENGINEER: React + Vite app for the engineering workflow, Data Hub, feedback review and governance |
| `shared/auth` | Sign-in, registration wizard, profile menu and user admin, used by all three sites |
| `shared/theme/theme.css` | The colour palette (`--tx-*` tokens): navy, slate, amber, teal for MONITOR, indigo for ENGINEER |
| `shared/links.ts` | Links between the landing site and the apps, in development and when deployed |
| `backend/app/main.py` | FastAPI app: surveys, videos, vision analysis, health checks |
| `backend/app/accounts.py` | Accounts, sessions, roles, password resets and feedback review |
| `backend/app/mvp.py` | Engineering workflow API (`/api/v1`): projects to reports |
| `backend/app/intelligence.py` | Data Hub API: datasets, versions, uploads and quality checks |
| `backend/app/manage.py` | Command-line admin tools |
| `backend/tests` | Backend test suite (pytest) |
| `api/index.py` | Vercel serverless entry point |
| `scripts/dev-all.mjs` | Starts the API, landing site and both apps for `npm run dev:all` |
| `scripts/prepare-vercel-output.mjs` | Combines the landing and app builds for Vercel |
| `storage/` | Local data, created automatically and not committed (see below) |
| `docs/API.md` | Endpoint reference |

## Accounts and roles

Everyone signs in with their own profile, so surveys, recordings, analyses and
feedback reviews record who did them. Accounts are stored in the TRAFFIX
database.

- **First run:** the first person to open either app goes through a short setup
  wizard and becomes the **Administrator**.
- **Sign in:** choose your profile under "Who's using TRAFFIX?" (or sign in
  with your email) and enter your password. One sign-in covers both MONITOR and
  ENGINEER in the same browser, and lasts 14 days.
- **Register:** "Create an account" opens a five-step wizard: name, contact,
  role, password, then review. Names are stored as separate **First name(s)**
  and **Surname** fields, exactly as typed.
- **Roles:** Field monitor, Engineer, Reviewer and Administrator. Engineers,
  reviewers and administrators can approve or reject feedback, but only an
  administrator can approve their own submission. Only administrators can give
  someone the Administrator role.
- **Manage people:** administrators use ENGINEER › Users to add people, change
  roles, edit details and switch profiles off. Profiles are never deleted, so
  past work keeps its author.
- **Forgotten password:** TRAFFIX cannot send email. An administrator issues a
  one-time reset code (ENGINEER › Users › key icon, valid for 30 minutes), and
  the person enters it under "Forgot password?". If no administrator can sign
  in, run these commands on the TRAFFIX machine:

  ```powershell
  python -m backend.app.manage users
  python -m backend.app.manage reset-code name@example.com
  ```

- **Dummy accounts for testing:** `python -m backend.app.manage seed-test-accounts`
  creates one account per role. Their emails and passwords are in
  [TEST_ACCOUNTS.md](TEST_ACCOUNTS.md). Local testing only.

Passwords are stored as salted PBKDF2-SHA256 hashes. Sessions use an HTTP-only
cookie named `traffix_session`.

## MONITOR

MONITOR has three pages:

- **Overview:** survey, recording and analysis totals, recent surveys, and the
  status of the vision model.
- **Surveys:** search surveys and open one to see its recordings. Each recording
  can be played back, analyzed (with live progress) and deleted. Completed
  analyses show counts by road-user type with mean confidence, a timeline of
  arrivals and the run settings. Deleting asks for confirmation and also removes
  the stored video file.
- **Capture:** pick the survey to save to, then record with the device camera
  (where the browser allows it) or upload a file. Uploads accept MP4, MOV, WEBM,
  MKV and AVI up to 500 MB, by drag and drop or file browser, with a progress
  bar.

## Video analysis (vision model)

Analysis uses Ultralytics YOLO for detection and Supervision ByteTrack for
tracking. These packages are optional and are not installed by default:

```powershell
pip install -r backend\requirements-vision.txt
```

Then provide model weights, by either:

- setting `TRAFFIX_MODEL_PATH` to a local YOLO weights file, or
- copying one into `storage/models` (the first `.pt`, `.onnx`, `.engine` or
  `.torchscript` file there, alphabetically, is used).

TRAFFIX never downloads weights. MONITOR › Overview and ENGINEER › Model
registry show whether the model and its dependencies are ready, and what is
missing if not.

How analysis works:

- It samples frames (10 per second of video by default) rather than every frame.
- It counts only road users: people, bicycles, cars, motorcycles, buses and
  trucks, plus minibus, kombi, van and taxi classes from custom models. A custom
  model whose class names match none of these has all its classes counted.
- It ignores tracks seen in fewer than 3 analyzed frames, which are usually
  false detections.
- It reports progress while running. Jobs still running when the API stops are
  marked failed on the next start, so they can be run again.

Tune it with these optional environment variables:

| Variable | Default | Effect |
| --- | --- | --- |
| `TRAFFIX_CONFIDENCE` | `0.35` | Minimum detection confidence (0.05–0.95) |
| `TRAFFIX_ANALYSIS_FPS` | `10` | Frames analyzed per second of video (1–60) |
| `TRAFFIX_MIN_TRACK_FRAMES` | `3` | Analyzed frames a track needs before it is counted (1–30) |
| `TRAFFIX_IMAGE_SIZE` | `auto` | Model input size: `auto` follows each video's resolution (1280–1920 px, so small, distant road users in aerial or high-mounted footage are still detected), or a fixed size in pixels (320–1920; lower is faster) |

Results are unique tracked objects. They are not validated traffic counts,
turning movements or engineering results.

## ENGINEER

ENGINEER's sections, in sidebar order:

| Section | What it does |
| --- | --- |
| Overview | Learning-system summary: feedback awaiting review, approved examples, knowledge sources and evaluations |
| Engineering workflow | Project-to-report workflow (below) |
| Feedback review | Review, edit, approve or reject corrections; export approved examples as JSONL |
| Data Hub | Datasets, versions, uploads and quality checks (below) |
| Knowledge base | Reference sources with full text, the values each states, and decisions where they disagree (below) |
| Evaluations | Evaluation suites and release gates |
| Model registry | Live status of the vision model; planned models are marked as not yet built |
| Users | Administrators only: manage people and issue reset codes |

The Evaluations page shows illustrative data and says so. The evaluation
runner is not connected yet.

### Knowledge base

ENGINEER › Knowledge base stores reference sources in the database
(`/api/knowledge`). Each source has its own page (`#knowledge/source/<id>`)
with its metadata, full text and *provisions*: the specific values it states
on a topic, such as "Minimum survey length per peak: 2 hours".

When sources state different values on the same topic, TRAFFIX ranks them and
suggests which should apply:

1. Only approved sources can decide. Drafts and sources in review are shown
   but never applied.
2. Higher authority wins: law and regulation, then approved local methods,
   then engineering standards, then project reports.
3. With the same authority, the more specific place wins: site, city,
   regional, national, then international.
4. With the same authority and place, the newer effective date wins.
5. Anything still level is a tie, with no suggestion.

A reviewer, engineer or administrator always confirms on the disagreement's
page (`#knowledge/conflict/<topic>`): apply a source, ask a source owner to
update, or escalate. The decision is recorded with their name and reason.
A decision covers the exact sources it was made on, so adding, approving,
editing or retiring a source on that topic reopens it instead of being
silently overruled. Editing an approved source's text, version, date or
jurisdiction sends it back for review. Nobody but an administrator can approve
a source they added. Administrators can load clearly labelled example sources
from the empty Knowledge base to see how this works.

### Engineering workflow

ENGINEER › Engineering workflow covers the full path from footage to report:

1. Create projects and intersections.
2. Upload intersection footage and run the YOLO/ByteTrack analysis.
3. Create an immutable traffic dataset from a completed analysis.
4. Save versioned, engineer-reviewed geometry.
5. Generate signal, lane and geometric alternatives.
6. Run baseline and alternative simulations under the same demand.
7. Generate and download a comparative PDF report.

Simulations use Eclipse SUMO when both `sumo` and `netconvert` are on the PATH,
and a deterministic local model otherwise. SUMO input files are always written
to `storage/sumo`. Reports and results name the engine used and its
limitations: they are comparative screening results, not guaranteed real-world
performance.

### Data Hub

ENGINEER › Data Hub registers sources and datasets and stores uploaded
documents and recordings under `storage/intelligence`. It provides:

- Three knowledge domains: engineering, project and local.
- Draft datasets, each with versions whose labels must be unique within the
  dataset.
- Source metadata and jurisdiction for every upload.
- File uploads up to 500 MB. Duplicate files (same content hash) are rejected.
- A pending upload-integrity check on every upload, which a reviewer marks
  passed or failed. Further quality checks can be added to any dataset.

Uploads never change production knowledge or model behaviour on their own.

## Data and configuration

All local data lives under `storage/`, which is created on first start and is
not committed to git:

| Path | Contents |
| --- | --- |
| `storage/traffix.db` | SQLite database (accounts, surveys, jobs, projects, datasets) |
| `storage/raw-videos` | Uploaded and recorded videos |
| `storage/models` | Optional YOLO weights (see Video analysis) |
| `storage/sumo` | Generated simulation inputs and outputs |
| `storage/reports` | Generated PDF reports |
| `storage/intelligence` | Data Hub uploads |

New columns added in later versions are applied to existing databases
automatically when the API starts.

Environment variables (all optional locally; see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///./storage/traffix.db` | Database connection. `postgres://` and `postgresql://` URLs are accepted. `POSTGRES_URL` or `POSTGRES_PRISMA_URL` are used if `DATABASE_URL` is unset |
| `TRAFFIX_DATA_DIR` | `storage` (`/tmp/traffix` on Vercel) | Where videos, models, reports and uploads are stored |
| `TRAFFIX_MODEL_PATH` | none | YOLO weights file (see Video analysis) |
| `TRAFFIX_CONFIDENCE`, `TRAFFIX_ANALYSIS_FPS`, `TRAFFIX_MIN_TRACK_FRAMES`, `TRAFFIX_IMAGE_SIZE` | see Video analysis | Analysis tuning |
| `TRAFFIX_PASSWORD_ITERATIONS` | `240000` | PBKDF2 iterations for new password hashes. Lower it only for tests |

Set a variable for the current PowerShell session before starting, for example:

```powershell
$env:DATABASE_URL = "sqlite:///./storage/local-test.db"
npm run dev:all
```

## Checks

| Command | What it checks |
| --- | --- |
| `npm run build` | Type-checks and builds both web apps |
| `npm run lint` | Lints both web apps with oxlint |
| `python -m pytest backend\tests` | Backend tests (install `backend\requirements-dev.txt` first) |

Health endpoints:

- `GET /api/health` reports whether the API process is responding.
- `GET /api/ready` checks the database connection and returns HTTP 503 if it is
  unavailable.

See [docs/API.md](docs/API.md) for every endpoint.

## Vercel deployment

`npm run build:vercel` builds all three sites and places both apps inside the
landing site's output. Vercel then serves the landing site at `/`, MONITOR at
`/monitor/`, ENGINEER at `/engineer/`, and the
FastAPI app through `/api` (entry point `api/index.py`, dependencies from the
root `requirements.txt`).

The deployment needs a persistent PostgreSQL database: set `DATABASE_URL` in the
Vercel project's environment settings before using sign-in, surveys or the
Data Hub. SQLite does not work on Vercel, because function storage is not
persistent. Without PostgreSQL, `/api/health` reports `degraded`, `/api/ready`
returns 503, and every other API route returns a clear 503 message.

Uploaded files go to temporary function storage on Vercel and can disappear.
Use a local install for durable video and document storage until object
storage is added. The vision model is not available on Vercel.
