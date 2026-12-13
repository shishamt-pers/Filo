# Filo

Filo is a 1:1 tutoring app built with React, Vite, Express, MongoDB, WebRTC, and Tigris object storage. Students submit a question or image, tutors accept requests, and matched pairs meet in a recorded video session. The app includes student and tutor dashboards and a password-protected `/admin` console.

This directory (`filo/`) is the complete application.

## What the app runs

Filo has three deployable parts:

1. **Frontend** — a Vite-built React single-page app. The production build is written to `dist/`.
2. **API** — `server/index.js`, an Express service for accounts, doubts, sessions, recordings, and admin actions.
3. **Call worker** — `worker.js`, a persistent Node service that handles WebSocket signaling and recording uploads.

MongoDB stores accounts and session metadata. Tigris stores doubt images and recording objects. Video bytes are not stored in MongoDB.

## Requirements

- Node.js 20.19 or newer and npm
- MongoDB (MongoDB Atlas or a reachable MongoDB server)
- A Tigris bucket and S3-compatible access credentials
- A modern browser with camera/microphone access, WebRTC, `MediaRecorder`, and canvas capture

For production calls, also provision a TURN service. The default STUN configuration is useful for development but cannot relay media through every restrictive network.

## Local development

### 1. Prepare MongoDB and Tigris

Create a MongoDB database user with read/write access. For Atlas, allow the development machine's IP in the cluster network-access rules. Filo explicitly selects the database named `filo`, regardless of the database name in the URI.

Create a Tigris bucket and an access key/secret with permission to read, write, and delete objects and manage multipart uploads. Creating the bucket ahead of time is recommended.

### 2. Configure the environment

From this directory:

```sh
cp env.example.txt .env
```

Edit `.env` and replace the placeholders:

```dotenv
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster-host>/?retryWrites=true&w=majority
JWT_SECRET=<long-random-secret>
ADMIN_PASSWORD=<unique-admin-password>

AWS_ACCESS_KEY_ID=<tigris-access-key>
AWS_SECRET_ACCESS_KEY=<tigris-secret-key>
AWS_ENDPOINT_URL_S3=https://t3.storage.dev
AWS_REGION=auto
TIGRIS_BUCKET=<your-bucket-name>
```

For a local MongoDB server, a URI such as `mongodb://127.0.0.1:27017/` can be used; the app still selects the `filo` database. URL-encode any special characters in a MongoDB username or password used in the connection URI.

The example file also sets local ports and origins. The defaults are:

| Setting | Default | Used by |
| --- | --- | --- |
| `PORT` | `3001` | API listening port, unless `API_PORT` is set |
| `API_PORT` | unset | Optional API-port override; also used by the Vite proxy |
| `WORKER_PORT` | `8787` | Call worker HTTP and WebSocket port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | API CORS allow-origin |
| `ALLOWED_ORIGIN` | `http://localhost:5173` | Worker WebSocket and recording-upload origin |
| `PUBLIC_WORKER_HTTP_URL` | `http://localhost:8787` | Worker upload URL and admin live-session lookup |
| `INTERNAL_API_SECRET` | placeholder | Shared API-to-worker authentication secret |
| `MAX_CALL_DURATION_MS` | `1500000` | Maximum call length (25 minutes) |
| `WARNING_AT_MS` | `1380000` | Call warning time (23 minutes) |
| `VITE_WORKER_URL` | unset | Production WebSocket URL; not needed in local development |
| `VITE_ICE_SERVERS_JSON` | Google STUN server | Client WebRTC ICE configuration |

`MONGODB_URI`, `JWT_SECRET`, and the Tigris settings are used by both the API and worker. `ADMIN_PASSWORD` is used by the API. `INTERNAL_API_SECRET` must have the same value in the API and worker environments.

Generate secrets rather than reusing the example placeholders. For example:

```sh
openssl rand -base64 48
```

Use the generated value for `JWT_SECRET` and a different generated value for `INTERNAL_API_SECRET`. Set a separate strong password for `ADMIN_PASSWORD`.

### 3. Install and start

```sh
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). `npm run dev` starts the Vite client, the API with automatic restarts, and the call worker. Vite proxies `/api` to the API and `/ws` and `/recording` to the worker.

Press `Ctrl+C` in the terminal to stop all development processes.

### 4. Try the app

1. Open the app and create a student account.
2. Open `/admin` and sign in with `ADMIN_PASSWORD`.
3. Activate a tutor account in the admin console, then sign in as that tutor in a separate browser or private window and switch availability online.
4. Submit a student question and accept it from the tutor account.
5. Allow camera and microphone access in both browsers. Recording begins when both participants join.
6. After the call, the student can leave a rating and both participants can find the session in their dashboards.

The call worker health endpoint is `http://localhost:8787/health`. It reports MongoDB connectivity, recording-storage readiness, active rooms, and worker uptime.

## Useful commands

Run these from the `filo/` directory:

```sh
npm run dev       # Start the client, API, and worker for development
npm run dev:client # Start only Vite
npm run dev:server # Start only the API with nodemon
npm run start:worker # Start only the call worker
npm start         # Start API and worker together without Vite
npm run check     # Check server-side JavaScript syntax
npm test          # Run the Node.js test suite
npm run build     # Build the production frontend into dist/
```

`npm start` is convenient for a single VM or a quick smoke test. For a hosted deployment, run the API and worker as separately managed persistent services so they can be configured, monitored, and restarted independently.

## How accounts, sessions, and recordings work

- Student and tutor sign-up/login use a shared email-identity collection. Passwords are stored as bcrypt hashes.
- Tutors need admin activation before they can accept requests. Tutors can switch between online and offline when they are not in a session.
- Students submit a written question or an image and choose a subject. Matching considers eligible online tutors; the first eligible tutor to accept wins.
- Student and tutor accounts are marked busy while a session is active and released when it ends. Students submit a 1–5 star rating and optional feedback afterward.
- The `/admin` console manages accounts and displays live and completed sessions. Admins can inspect session participants, the linked doubt, end reason, rating, and feedback; filter history by date/time; and delete an individual recording or doubt image.
- Student and tutor dashboards show session history below the main dashboard content. They load ten sessions at a time, support date/time filtering, and provide a “Load 10 more” action. If an admin deletes a recording, participants still see the session row with a deletion notice.
- Once both participants join, browser-side recording starts automatically. The browser uploads bounded chunks to the worker, which stores the completed multipart object in Tigris. MongoDB stores the object key and session metadata, not media bytes. Admin and participant playback uses short-lived signed URLs.

Recording uses a 960×540 composite at 12 FPS and requests 450 kbit/s video and 64 kbit/s audio. The browser must support `MediaRecorder`, canvas capture, and WebRTC. The worker asks the browser recorder to upload its final chunk before it completes the Tigris multipart object.

The call worker keeps room coordination in memory and must run as a single active instance. Running multiple workers without shared room coordination and sticky WebSocket routing can split participants into different rooms.

## Production deployment

Filo can be hosted on any platform that supports static Vite sites, persistent Node services, WebSocket upgrades, and HTTP uploads. A typical deployment has:

```text
Browser
  ├── Frontend: static dist/ site
  ├── /api/*: Express API
  ├── WebSocket: call worker
  └── /recording/*: call worker upload endpoint

Express API ── MongoDB
             ├─ Tigris (signed URLs and doubt images)
             └─ call worker (/internal/sessions)

Call worker ── MongoDB and Tigris
```

### 1. Provision production services

1. Create a production MongoDB cluster and a dedicated database user with least-privilege read/write access.
2. Configure the cluster's network/IP allowlist so both the API and worker can connect.
3. Create a production Tigris bucket and a dedicated access key/secret. Do not reuse development credentials.
4. Deploy the API as a persistent Node service running `node server/index.js`.
5. Deploy the call worker as a persistent Node service running `node worker.js`. The service must accept WebSocket upgrades and normal HTTP `POST` and `DELETE` requests.
6. Build and deploy the Vite frontend as a static site.

Do not run the call worker as a serverless function: it keeps live room state in process memory.

### 2. Configure API and worker environment

Set the following in the API service:

```dotenv
MONGODB_URI=<production-mongodb-uri>
JWT_SECRET=<strong-random-secret>
ADMIN_PASSWORD=<unique-strong-password>

AWS_ACCESS_KEY_ID=<production-tigris-key>
AWS_SECRET_ACCESS_KEY=<production-tigris-secret>
AWS_ENDPOINT_URL_S3=https://t3.storage.dev
AWS_REGION=auto
TIGRIS_BUCKET=<production-bucket-name>

CLIENT_ORIGIN=https://app.example.com
ALLOWED_ORIGIN=https://app.example.com
PUBLIC_WORKER_HTTP_URL=https://calls.example.com
INTERNAL_API_SECRET=<different-strong-random-secret>
```

Set the same `MONGODB_URI`, `JWT_SECRET`, Tigris settings, and `INTERNAL_API_SECRET` in the worker service. The worker also needs `ALLOWED_ORIGIN`, `PUBLIC_WORKER_HTTP_URL`, and (if changing the call limits) `MAX_CALL_DURATION_MS` and `WARNING_AT_MS`.

Important details:

- MongoDB always uses the database name `filo`; the database name in the URI is not used to select another database.
- `CLIENT_ORIGIN` and `ALLOWED_ORIGIN` must exactly match the browser-facing scheme, host, and port, with no path or trailing slash.
- `PUBLIC_WORKER_HTTP_URL` must be reachable by the browser for recording uploads and by the API for admin live-session metrics. Use `https://` in production and do not add a trailing slash.
- `INTERNAL_API_SECRET` must be identical in the API and worker. It is not a browser setting.
- If the platform assigns a port through `PORT`, the API uses it. Set `WORKER_PORT` to the port assigned or exposed for the worker; the worker does not use the API's `PORT` variable.
- Store secrets in the hosting provider's secret/environment-variable manager. Do not commit `.env`, put server secrets in `VITE_*` variables, or print credentials in deployment logs.

### 3. Configure and build the frontend

Set these variables in the frontend's **build environment** before running `npm run build`:

```dotenv
VITE_WORKER_URL=wss://calls.example.com
VITE_ICE_SERVERS_JSON=<ICE-server-JSON>
```

`VITE_WORKER_URL` must be a public secure WebSocket URL (`wss://`). The client appends the room and ticket parameters. If a reverse proxy exposes the worker at a path such as `/ws`, include that path in the URL.

`VITE_ICE_SERVERS_JSON` is optional for basic connectivity; without it, the app uses a public STUN server. For production reliability, configure TURN as well. This value is bundled into the frontend and is visible to users. Use provider-supported short-lived TURN credentials rather than embedding a long-lived private credential.

For example, replace the host and short-lived credentials with values from your TURN provider:

```dotenv
VITE_ICE_SERVERS_JSON=[{"urls":"turn:turn.example.com:3478?transport=udp","username":"short-lived-user","credential":"short-lived-password"}]
```

Build and publish the static output:

```sh
npm ci
npm run build
```

Publish the contents of `dist/`. Changes to `VITE_WORKER_URL` or `VITE_ICE_SERVERS_JSON` require a new frontend build and redeployment.

### 4. Configure routing and TLS

The production frontend calls the API using same-origin paths such as `/api/...`. Configure a reverse proxy, platform rewrite, or edge rule so that:

| Public route | Destination |
| --- | --- |
| `/api/*` | Express API |
| WebSocket URL configured by `VITE_WORKER_URL` | Call worker, with WebSocket upgrades enabled |
| `https://calls.example.com/recording/*` | Call worker HTTP upload endpoint |
| `https://calls.example.com/internal/sessions` | Call worker; its `INTERNAL_API_SECRET` check protects this endpoint |
| `/`, `/admin`, `/call/*`, `/review/*` | Frontend static files, with unknown app routes falling back to `index.html` |

Terminate TLS at the hosting platform or reverse proxy. Use HTTPS for the site and API, and WSS for the call connection. Configure upload-body limits and upstream timeouts to allow the worker's recording requests (each upload chunk is limited to 8 MB; the worker request timeout is 120 seconds). Forward WebSocket `Upgrade` and `Connection` headers to the worker.

If the frontend, API, and worker use different hostnames, the frontend host still needs to proxy or rewrite `/api/*` to the API because the app uses relative API paths. Set `CLIENT_ORIGIN` and `ALLOWED_ORIGIN` to the actual frontend origin.

### 5. Verify the deployment

1. Check the worker health URL, for example `https://calls.example.com/health`. It should report `"mongodb":"connected"` and `"recordingStorage":"ready"`.
2. Open the deployed site and confirm registration/login work.
3. Sign into `/admin` using `ADMIN_PASSWORD`; activate a tutor.
4. Test a student request and tutor acceptance using two browser sessions.
5. Confirm the WebSocket connects, both participants can exchange media, the recording indicator appears, and a completed recording can be replayed.
6. Check admin live-session metrics and confirm the API can reach the worker's protected `/internal/sessions` endpoint.
7. Test a direct page refresh on `/admin`, `/call/...`, and `/review/...` to verify the static-host fallback to `index.html`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| API returns 404 or the frontend receives HTML instead of JSON | Configure the frontend host's `/api/*` rewrite to the Express API. |
| API or worker cannot connect to MongoDB | Check `MONGODB_URI`, database-user permissions, TLS settings, and the cluster's network/IP allowlist. |
| Worker health reports recording storage unavailable | Check Tigris endpoint, bucket name, region, credentials, and bucket permissions in the worker environment. |
| Recording uploads fail in production | Check `PUBLIC_WORKER_HTTP_URL`, HTTPS/CORS origin settings, proxy body-size/time limits, and that `/recording/*` reaches the worker. |
| Call signaling fails | Check `VITE_WORKER_URL`, WSS support, WebSocket proxy headers, and `ALLOWED_ORIGIN`; rebuild the frontend after changing `VITE_WORKER_URL`. |
| Participants connect but cannot establish media | Configure TURN in `VITE_ICE_SERVERS_JSON`; STUN alone does not work through every firewall or NAT. |
| Admin live-session panel is unavailable | Check that `PUBLIC_WORKER_HTTP_URL` is reachable from the API and that the API and worker use the same `INTERNAL_API_SECRET`. |
| `/admin`, `/call/...`, or `/review/...` fails on refresh | Configure the static host to serve `dist/index.html` as the SPA fallback. |

Never commit `.env` or use the example placeholder secrets in production. Keep MongoDB and Tigris credentials server-side, rotate any secret that has been exposed, and use separate development and production resources.
