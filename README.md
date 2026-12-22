# Routine Planner v3 — account edition

A self-hosted multi-user web app for personal routines and placement preparation. Every registered user has their own persistent profiles, task checklists, daily timetables, notes, progress and reminder settings. The server uses SQLite; it does not require a hosted database, MongoDB, a paid API or a frontend build.

## Features

- Register using email and password (minimum 12 characters), sign in and sign out.
- Individual account data, loaded from the server after login.
- Blank custom routine or 30-day placement roadmap: 120 Java DSA exercises, 30 days of Agentic AI resources, and a seven-day MERN project sprint, plus placement preparation.
- Editable tasks, checklists, daily notes, progress, and day-specific or recurring timetable blocks.
- Multiple personal routine profiles within one account, up to 50 profiles, 1–90 days per profile. Built-in study content covers the first 30 days.
- Timetable alarms at start time or 5, 10, 15, 30 or 60 minutes earlier; repeated or one-day reminders, sound, notifications, snooze and calendar export.
- JSON export/import for backups and migration from the earlier browser-only planner.
- Responsive web interface; separate account login and setup screen.

## 1. Run locally

Install Node.js 22.13 or newer (Node 24 recommended and used for testing).

```sh
npm test
npm start
```

Open http://localhost:8080. Create your account and your first routine. There are no dependencies to install. All database tables are created automatically under `data/routine.sqlite` on first start. For local access from your computer only, start with `HOST=127.0.0.1 npm start` on Linux/macOS, or set `$env:HOST="127.0.0.1"` in PowerShell and then run `npm start`.

## 2. Docker deployment

On your server with Docker and Docker Compose installed:

```sh
cp .env.example .env
docker compose up -d --build
docker compose ps
docker compose logs -f routine-planner
```

By default, Docker binds the application to `127.0.0.1:8080` and configures `http://localhost:8080` for local testing. For public deployment, **before serving real accounts**:

1. Set `PUBLIC_ORIGIN=https://planner.your-domain.example` in `.env` (replace with your actual domain).
2. Point your domain's DNS to your server.
3. Configure an HTTPS reverse proxy, such as Caddy or Nginx with a valid TLS certificate, to forward traffic to the app on `127.0.0.1:8080`. Enable HTTPS and redirect HTTP to HTTPS. For example, once Caddy is installed on the host and the domain is configured, an illustrative Caddyfile is:

   ```
   planner.your-domain.example {
       reverse_proxy 127.0.0.1:8080
   }
   ```

4. Run `docker compose up -d --build` again and visit your HTTPS domain. Users can register via that link.

The app sends Secure cookies automatically for HTTPS origins. Keep the default loopback binding behind the reverse proxy. Do not expose a public plain-HTTP instance with real passwords. The reverse proxy's IP may be shared by all visitors for the app's per-IP throttles; configure request limits at the proxy and revisit rate-limit thresholds if operating at scale.

The Compose named volume `routine-data` persists account and planner data across container restarts/rebuilds. Do not run `docker compose down -v` unless you intentionally want to erase all accounts.

### Alternative: Node on a VPS

The app can also run directly on a server (Linux example):

```sh
NODE_ENV=production PUBLIC_ORIGIN=https://planner.your-domain.example HOST=127.0.0.1 PORT=8080 DATA_DIR=/absolute/persistent/path npm start
```

Use a process manager or system service to keep it running and configure the same HTTPS reverse proxy. Run as a non-root user and make the data directory writable only by that service account. Make sure the configured origin exactly matches the browser's public origin, including any non-default port.

This is a persistent Node server, not a static-only site. A stateless serverless deployment or static-only host will not preserve its SQLite file. Use one server instance with durable local storage.

## 3. How to use the app

1. Click **Create account** and enter your name, email and password.
2. Choose a blank routine or the placement roadmap; pick a start date and duration.
3. Edit your timetable, tasks and notes. Tick tasks to update progress.
4. Open any timetable block's alarm settings; choose repeat and reminder lead time.
5. Enable sound and optionally notifications in Alarms. Wait for **Saved to your account** before closing the page.
6. Sign out on shared devices. Sign in on another device using the same account to load saved data. Accounts do not share profiles, tasks or settings.

Changes are saved automatically to the database after a short delay. This is account persistence, not live multi-device collaboration. Edits from two simultaneously open tabs may conflict; export a backup if needed and reload the latest state before continuing. A tab from a previously signed-in account cannot overwrite a newly signed-in account's data.

To move data from the earlier local-storage version, export its JSON backup before switching sites, sign in here, and choose **Import a previous backup** or **Import backup**. Only import backups you trust. Backup files contain your private routines and notes; store them securely.

### Alarm limitations

Alarm settings sync with your account. Sound and notification permissions are per device/browser. The web page must be open, signed in, and running; browser background throttling, sleep, or device restrictions may delay reminders. Service worker notifications need browser permission and a secure context (HTTPS or localhost). Closing the page does not guarantee reminders, and it cannot ring when the device is off. Export a calendar reminder or use a native calendar/alarm for reminders while the app is closed. Timetable times use the device's local time zone.

## 4. Storage and security

- Passwords are salted and hashed using scrypt; raw passwords are never stored.
- Random session secrets are hashed in SQLite. The browser receives an HttpOnly, SameSite=Strict session cookie with a seven-day expiry, Secure on HTTPS. The server validates session and account ownership, and rejects cross-origin mutations.
- Registration/login are rate-limited and SQL queries use parameters. API responses containing data use no-store caching. The server serves only known static assets; the database cannot be downloaded via a static route.
- Each account's planner is stored with a revision to avoid silent overwrite from outdated tabs.
- This edition does not implement email ownership verification, forgot-password email, social login, MFA, account deletion UI or an admin console. Users must keep their passwords safe. Do not present registration as verified email ownership.
- Account data is not end-to-end encrypted; whoever administers the server and its database can access saved planner content. Restrict DB permissions, monitor your server, keep Node and the OS updated and establish a privacy/deletion policy before a public launch.
- Back up the SQLite database and maintain restore procedures. Stop the app cleanly before copying the complete data directory, or use SQLite's consistent backup mechanisms when live. Never copy only a live database file while WAL writes are taking place.

## 5. API endpoints

All requests use the same server origin. Mutating browser requests include JSON Content-Type, Origin matching the configured site, and `X-Routine-Request: 1`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | /api/register | Create account with name, email, password and issue session |
| POST | /api/login | Authenticate and issue session |
| GET | /api/session | Return signed-in user or null |
| GET | /api/planner | Read only the signed-in user's planner and its revision |
| PUT | /api/planner | Save using accountId, revision and data |
| POST | /api/logout | Sign out the specified current account and invalidate session |
| GET | /healthz | Server and database health check |

## 6. Files and tests

```
routine-planner/
├── server.js             Node HTTP API, auth, sessions and SQLite
├── package.json          Start and test commands
├── dist/
│   ├── index.html         Login and planner UI
│   ├── style.css          Responsive styles
│   ├── account.js         Authentication and save/sync client
│   ├── app.js             Routines, tasks, progress and settings
│   ├── data.js            DSA, MERN, AI learning data
│   ├── alarm-core.js      Reminder calculations
│   ├── alarms.js          Scheduler and reminder UI
│   └── alarm-sw.js        Notification clicks
├── tests/
├── Dockerfile
├── compose.yaml
└── .env.example
```

`npm test` runs syntax checks, validates study data and required HTML references, exercises alarm calculations and simulated alarm UI, then launches a real Node server with a temporary SQLite database to test registration, correct/incorrect login, cross-origin denial, private data isolation, stale-tab account mismatch, revisions, logout and persistence after restart.

The automated tests use no real users, accounts, or external services. Docker and real-device notification behavior must be validated in the deployment environment.
