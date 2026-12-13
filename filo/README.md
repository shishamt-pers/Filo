# Filo

A self-contained JavaScript (React JSX, no TypeScript) tutoring app with student/tutor accounts, one-to-one WebRTC classes, automatically recorded classes, Tigris object storage, MongoDB, and one password-protected `/admin` console.

## Requirements and local setup

- Node.js 20.19 or newer
- A MongoDB Atlas cluster (or local MongoDB)
- A Tigris bucket and its S3-compatible access key/secret for recordings

From this directory:

```sh
cp .env.example .env
# Set MONGODB_URI, JWT_SECRET, ADMIN_PASSWORD, and the Tigris values in .env.
npm install
npm run dev
```

Open `http://localhost:5173`. The root `filo/` directory contains the complete app; the original starter folders are not runtime dependencies. MongoDB always uses the database named `filo` regardless of the database name in the connection URI.

`npm run build` builds the React client. `npm run check` checks the server-side JavaScript syntax. `npm start` starts the API and signaling/recording worker together. The API listens on `PORT` (3001 by default) and the WebSocket worker on `WORKER_PORT` (8787 by default).

## Accounts and admin

Student and tutor sign-up/login share an email identity collection. Password hashes use bcrypt. Tutor activation and account management remain available in `/admin`. The same admin page includes live class status, recent class history, and recording playback; its password comes from `ADMIN_PASSWORD`.

The sign-in and sign-up screen displays the class recording notice before authentication. Once both class participants join, recording starts automatically and a visible in-call indicator appears. Screen sharing and in-call recording-consent prompts are not included. Students and tutors can replay or download only recordings for classes they joined. Admin recording links are short-lived signed URLs.

## Recordings and resource use

Recording media is streamed in bounded multipart chunks directly to Tigris; MongoDB stores only small class metadata and the object key, never video bytes. Browser-side recording scales the composite to 960×540 at 12 FPS and requests a 450 kbit/s video / 64 kbit/s audio encode. This avoids server-side transcoding and substantially reduces Tigris storage and server compute. Browsers must support `MediaRecorder`, canvas capture, and WebRTC.

The WebSocket worker is intentionally a single room-coordinator process because room membership is in memory. A single worker can serve many concurrent two-person rooms; for production, provision adequate CPU/network capacity, configure a TURN service for restrictive networks, and monitor the worker. Multi-replica scaling requires shared room coordination and sticky WebSocket routing.

## Deployment

Deploy the Vite frontend and Express API, and run `worker.js` as a persistent Node service that supports WebSockets and HTTP uploads. Configure the same `MONGODB_URI`, `JWT_SECRET`, Tigris credentials/bucket, and `INTERNAL_API_SECRET` for both services. Set `CLIENT_ORIGIN` and `ALLOWED_ORIGIN` to the frontend origin, `PUBLIC_WORKER_HTTP_URL` to the public worker HTTP URL, and build the frontend with `VITE_WORKER_URL` set to the worker's `wss://` URL. Configure TURN credentials in `VITE_ICE_SERVERS_JSON` when needed.

Never commit `.env` or use the example placeholder secrets in production.
