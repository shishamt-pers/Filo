# Filo

A small JavaScript-only React and Express app for Filo, a one-to-one tutoring platform. It includes a public landing page, separate student and tutor account flows, lightweight dashboards, and an admin area. Tutor matching is a visual placeholder; there is no matching service or messaging feature.

## Run locally

1. Install Node.js 20.19+ and a MongoDB database (MongoDB Atlas works).
2. Copy `.env.example` to `.env`, then set `MONGODB_URI`, `JWT_SECRET`, and `ADMIN_PASSWORD`.
3. Install packages and start the app:

   ```sh
   npm install
   npm run dev
   ```

4. Open `http://localhost:5173`. The admin login is at `http://localhost:5173/admin`.

For production, build the client with `npm run build` and run the API with `npm start`. The API listens on port `3001` by default; configure `PORT` and `CLIENT_ORIGIN` as needed.

## Data and access

- Student and tutor profiles are stored in separate MongoDB collections, with a shared identity collection enforcing unique email addresses across both account types.
- Passwords are hashed with bcrypt. Admin access uses `ADMIN_PASSWORD` from the environment and a signed session token; do not commit `.env`.
- Profile `createdAt` and `updatedAt` timestamps are managed by MongoDB/Mongoose.
- Internal account behaviour is managed by admins. Student accounts start as `New` and become `Normal` after three days unless their behaviour is manually changed. Tutor accounts start as `Not activated`; admins must change them to `New` before tutors can sign in. Activated tutors become `Normal` three days after activation unless an admin changes their behaviour. `Flagged`, `Marked for deletion`, and `Suspended` are also available; suspended accounts cannot sign in or use authenticated account features. Admins can filter by account behaviour and permanently delete student or tutor accounts. Student availability is manually set to `Busy` or `Not busy` by the student or an admin; it is not tracked automatically. Tutor availability is `online`, `offline`, or `busy`. Tutor team reviews include `Good`, `Average`, and `Not acceptable`. Tutors select one or more teaching subjects from the available subject list.
- The connect form checks for a question or picture and a selected subject, then shows a connecting state. It does not send the question to a tutor.