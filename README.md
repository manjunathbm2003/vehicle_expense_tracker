# Vehicle Expense Tracker

Real mileage, service history, reminders and a mod wishlist for your bikes and cars.

```
frontend/          The screens (plain HTML, CSS and JavaScript, no build step)
  index.html
  style.css
  js/app.js        Screens, forms and one-tap entry
  js/native.js     What differs inside the phone app
  js/vehicles.js   Brands, models and starting reminders for bikes and cars
  js/quick.js      Understands lines such as "500 840 full"
  js/calc.js       Mileage, odometer guesses and reminders
  js/push.js       Turns notifications on for a device
  sw.js            Shows notifications when the app is closed
  js/store.js      Saves to the backend, or to Claude when opened there
backend/           The server (Node.js, Fastify, Postgres)
  src/server.js    Starts everything
  src/app.js       The API
  src/auth.js      Passwords and sessions
  src/google.js    Continue with Google
  src/neon-auth.js Email and password accounts, through Neon Auth
  src/db.js        Database connection and tables
  src/reminders.js Weekly reminders
  src/push.js      Sends notifications
  src/mail.js      Sends email
  src/schemas.js   Checks every entry before it is saved
  src/photos.js    Reads bills and odometers from photos
  src/privacy.html The privacy page
  test/            Tests
  data/            Local database, made on first start. Not used when DATABASE_URL is set.
mobile/            Turns the frontend into an iPhone and Android app
  app.json         The app's id, name and server address
  build.mjs        Makes and updates the app projects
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
- **Google sign-in on your computer:** set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (step 2 below). Without them, you sign in with an email and password.
- **Email and password accounts:** kept by Neon Auth when `DATABASE_URL` and `NEON_AUTH_BASE_URL` are set (run `neon env pull` in `backend`). Online, also run `neon neon-auth domain add https://<your app>.onrender.com`, or sign-up is refused. Without Neon Auth, passwords stay in your own database and work only on your own computer.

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

## Weekly reminders

People turn these on under Due. At most once a week, and only when a job is overdue or due soon, they get a notification, an email or both.

- **Notifications** need no setup. They work on `localhost` and on https addresses. On iPhone, the app must first be added to the Home Screen.
- **Email** needs an account at https://resend.com. Verify a domain there, then set `RESEND_API_KEY` and `EMAIL_FROM`. Without them the email choice is hidden.
- **On Render's free plan** the server sleeps and cannot send anything. Have a free service such as https://cron-job.org open `https://<your app>.onrender.com/api/health` once a day, between 9:00 and 20:00 India time. That wakes the server, and it checks for due jobs right after starting.

## iPhone and Android app

The same frontend runs as an app through [Capacitor](https://capacitorjs.com). Put the server online first, because the app talks to it over https.

You need Node.js 24 or newer. For Android, [Android Studio](https://developer.android.com/studio). For iPhone, a Mac with Xcode.

1. In `mobile/app.json`, set `id` (such as `com.manju.garage`), `name` and `server`. The id can never change once the app is in a store.
2. On the server, set `APP_ID` to the same id and restart it.
3. In `mobile`, run `npm ci`, then `npm run setup`. This makes the `android` and `ios` projects. Commit them.
4. Run `npm run android` or `npm run ios` to open the project, and press Run.

After changing the frontend, run `npm run sync` and release a new version of the app. Changes to the server need no new version.

Before you publish:

- **Accounts:** Google Play charges once, Apple charges yearly.
- **Apple and Google sign-in:** Apple usually wants a second sign-in that can hide the person's email, such as Sign in with Apple, in apps that offer Google sign-in. That is not built yet.
- **Reminders:** the app offers the weekly email. Notifications in the app need Firebase and Apple's push service, which are not set up yet. On the website they work as before.
- **Privacy:** both stores ask for a privacy page (`<server>/privacy`) and a way to delete the account in the app. Both exist.

## Feedback and marketing

Sign in with an address from `ADMIN_EMAILS` and open the Feedback tab. Below the form are everyone's feedback and a button that copies the email list. The list holds only people who said yes to marketing email. Copy it again before each mailing, because people can change their answer, and put a way to unsubscribe in every email.

## API

Data routes need the session cookie that sign-in sets.

| Route | Does |
|---|---|
| `GET /api/auth/google`, `/api/auth/google/callback` | Google sign-in |
| `POST /api/auth/app` | Finishes Google sign-in in the phone app |
| `POST /api/signup`, `/api/login` | Email and password |
| `POST /api/logout` | Sign out |
| `GET`, `PUT`, `DELETE /api/me` | Who is signed in, their email choice, delete the account |
| `GET /api/items` | All your entries |
| `PUT`, `DELETE /api/items/:id` | Save or delete one entry |
| `PUT /api/devices`, `POST /api/devices/remove` | Notifications on or off for one device |
| `GET`, `POST /api/unsubscribe` | Stop reminder emails from the link in them |
| `POST /api/feedback` | Send feedback |
| `GET /api/admin` | Feedback and marketing list, owner only |
| `POST /api/photos` | Read one to four photos |
| `GET /api/config`, `/api/health` | Sign-in methods, server check |
