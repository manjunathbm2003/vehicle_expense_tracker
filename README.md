# Vehicle Expense Tracker

Real mileage, service history, reminders and a mod wishlist for your bikes and cars.

```
frontend/          The screens (plain HTML, CSS and JavaScript, no build step)
  index.html
  style.css
  js/app.js        Screens, forms and one-tap entry
  js/vehicles.js   Brands, models and starting reminders for bikes and cars
  js/quick.js      Understands lines such as "500 840 full"
  js/calc.js       Mileage, odometer guesses and reminders
  js/store.js      Saves to the backend, or to Claude when opened there
backend/           The server (Node.js, Fastify, Postgres)
  src/server.js    Starts everything
  src/app.js       The API
  src/auth.js      Passwords and sessions
  src/google.js    Continue with Google
  src/db.js        Database connection and tables
  src/schemas.js   Checks every entry before it is saved
  src/photos.js    Reads bills and odometers from photos
  src/privacy.html The privacy page
  test/            Tests
  data/            Local database, made on first start. Not used when DATABASE_URL is set.
render.yaml        Hosting setup for Render
```

## Start it on Windows

1. Install Node.js 22.13 or newer from https://nodejs.org.
2. Double-click `start.bat`. The first start downloads the packages.
3. Open http://localhost:3000 and create an account.

On any system: `cd backend`, `npm ci`, `npm start`. Run the tests with `npm test`.

## Bring over entries from the Claude version

There, open History and choose Copy backup. Here, choose Restore a backup and paste it.

## Settings

Copy `backend/.env.example` to `backend/.env` and edit it.

- **Use it from your phone on the same Wi-Fi:** set `HOST=0.0.0.0`, restart, and open `http://<your computer's IP>:3000`. Do this only on a network you trust, because it is not encrypted.
- **Read bills from photos:** set `ANTHROPIC_API_KEY` to a key from https://platform.claude.com. Photos then go to Claude and each one is billed to that account. The default model keeps request data for 30 days; set `CLAUDE_MODEL` to use another.
- **Google sign-in on your computer:** set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (step 2 below). Without them, you sign in with an email and password. That fallback is always off in production.

## Put it online

The app runs on Render and the data lives in Neon, a hosted Postgres. Both have free plans.

1. **Database.** Create a project at https://neon.com, in the region closest to your users. Copy its connection string. This is `DATABASE_URL`.
2. **Google.** At https://console.cloud.google.com create a project and open Google Auth Platform.
   - Fill in the app name and support email, and choose External users.
   - Create a client of type Web application. Add these authorised redirect URIs:
     - `http://localhost:3000/api/auth/google/callback`
     - `https://<your app>.onrender.com/api/auth/google/callback`
   - Copy the client id and secret. Under Audience, publish the app, or only the test users you list can sign in.
3. **Code.** Push this folder to a GitHub repository.
4. **Render.** At https://render.com choose New, Blueprint, and pick the repository. Enter the values it asks for. `ADMIN_EMAILS` is your own Google address.
5. Open the address Render shows. If it differs from the one in step 2, correct the redirect URI in Google. Add `https://<your app>.onrender.com/privacy` as the privacy policy there.

With your own domain, also set `PUBLIC_URL=https://your.domain` in Render and add its redirect URI in Google.

## Feedback and marketing

Sign in with an address from `ADMIN_EMAILS` and open the Feedback tab. Below the form are everyone's feedback and a button that copies the email list. The list holds only people who said yes to marketing email. Copy it again before each mailing, because people can change their answer, and put a way to unsubscribe in every email.

## API

Data routes need the session cookie that sign-in sets.

| Route | Does |
|---|---|
| `GET /api/auth/google`, `/api/auth/google/callback` | Google sign-in |
| `POST /api/signup`, `/api/login` | Email and password, on your own computer only |
| `POST /api/logout` | Sign out |
| `GET`, `PUT`, `DELETE /api/me` | Who is signed in, their email choice, delete the account |
| `GET /api/items` | All your entries |
| `PUT`, `DELETE /api/items/:id` | Save or delete one entry |
| `POST /api/feedback` | Send feedback |
| `GET /api/admin` | Feedback and marketing list, owner only |
| `POST /api/photos` | Read one to four photos |
| `GET /api/config`, `/api/health` | Sign-in methods, server check |
