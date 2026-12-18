# Hosting PayNote on HomeDroid (Android)

PayNote has two production shapes:

- **Offline UI only** — static `dist/`, no backend; encrypted records stay in each
  browser's IndexedDB.
- **Self-hosted full stack** — one Node process serves the production UI and the
  `/api/*` server on a single port. Users sign in and records live in the
  server-side SQLite database.

## Self-hosted full stack (recommended)

| Field | Value |
| --- | --- |
| Build command | `npm run build:full` |
| Start command | `npm run start:full` |
| Port | `8787` |
| Persistent data | `PAYNOTE_DB_PATH` (default `./data/paynote.sqlite`) |

`npm run build:full` builds the UI in `selfhosted` mode with a same-origin API
base. It also writes `dist/paynote-build.json`, which records the build mode.

`npm run start:full` runs one HTTP server: `/api` and `/api/*` go to the API
handler, everything else is served from `dist/`. It listens on `PORT` (default
`8787`) and `HOST` (default `0.0.0.0`), so only one port needs exposing.

Before listening, `start:full` verifies that `dist/index.html` exists and that
`dist/paynote-build.json` says `selfhosted` with no split-origin API base. This
prevents accidentally serving an offline or split-origin UI that would ignore
the packaged API. Set `PAYNOTE_ALLOW_OFFLINE_BUILD=1` only if you intentionally
want to override that check.

On Android, use `npm run build:deploy` instead of `build:full` when the native
`guchho` binaries cannot run. It skips `tsc` and builds through `@guchho/wasm`:

```sh
PAYNOTE_MODE=selfhosted npm run build:deploy
npm run start:full
```

## Offline UI only

| Field | Value |
| --- | --- |
| Build command | `npm run build:deploy` |
| Start command | `npm run start` |
| Port | `3000` |

`npm run start` runs `scripts/serve.mjs`, a zero-dependency static server that
reads `PORT` (default `3000`) and `HOST` (default `0.0.0.0`) and serves `dist/`.
This mode has no `/api` backend.

## HTTPS is required

The app uses Web Crypto (`crypto.subtle`) for PIN derivation and AES-256-GCM.
Browsers only expose it in a **secure context**, so opening
`http://192.168.31.42:8787` from another device loads the UI but breaks the PIN
and encryption. Use one of:

- **Cloudflare Tunnel** — a public HTTPS hostname that forwards to the local
  single port. See below.
- **Tailscale Serve** — a real HTTPS certificate on a private `*.ts.net` URL,
  reachable only from your tailnet.
- A HomeDroid HTTPS/domain feature, if available.
- `http://localhost:8787` — works only on the phone itself, because `localhost`
  is treated as a secure context. Other LAN devices still need HTTPS.

### Cloudflare Tunnel

Run the server on the single production port, then point a tunnel at it:

```sh
PAYNOTE_DB_PATH=./data/paynote.sqlite npm run start:full
cloudflared tunnel --url http://127.0.0.1:8787
```

Open the generated `https://...` URL. The tunnel forwards both the UI and
`/api/*` to the same local port.

- Set `PAYNOTE_TRUST_PROXY=1` when the proxy sets `X-Forwarded-*` headers. This
  lets the server use `X-Forwarded-Host` for same-origin checks and
  `X-Forwarded-For` for client IPs.
- `X-Forwarded-Proto: https` automatically marks the session cookie `Secure`.
  If your proxy does not send it, set `PAYNOTE_SECURE_COOKIES=true`.
- Leave `PAYNOTE_CORS_ORIGIN` unset for same-origin full-stack deploys. Set it
  only for a split-origin frontend such as GitHub Pages.
- For a tunnel-only deployment you can bind locally with `HOST=127.0.0.1`.

### Tailscale Serve

1. In the Tailscale admin console, enable **MagicDNS** and **HTTPS certificates**.
2. On the device, run `tailscale serve --bg http://127.0.0.1:8787`.
3. Open `https://<machine>.<tailnet>.ts.net` from any device on your tailnet.

Install the PWA from the `https://` URL so the service worker can register.

## Verifying the server

Full stack on `8787`:

```sh
curl -I http://127.0.0.1:8787/
curl -I http://127.0.0.1:8787/sw.js
curl -I http://127.0.0.1:8787/sqlite.worker.js
curl -I http://127.0.0.1:8787/assets/<hashed>.wasm
curl -s http://127.0.0.1:8787/api/health
```

The static files should return `200` with the correct `Content-Type`, and
`/api/health` should return JSON. Hashed assets under `/assets/` are cached as
immutable, while `index.html` and `sw.js` are `no-cache`.

The service worker passes `/api` and `/api/*` straight to the network, so API
responses are never served from the app cache.

## Notes

- Google Drive integration setup and usage: [Google Drive integration setup](google-drive-setup.md).
- Offline mode keeps data in each browser. Self-hosted mode stores it in the
  server SQLite database, scoped to each signed-in user.
- `scripts/serve.mjs` falls back to `index.html` for extensionless routes, so
  shared receipt links keep working.
- Keep `PAYNOTE_DB_PATH` (and optional `PAYNOTE_BACKUP_DIR`) on persistent
  storage. Clearing browser storage only affects offline mode.
- To reset the full server database, stop `npm run start:full` and run
  `npm run db:reset`. It deletes users, sessions, and all records; the next
  start recreates an empty database. Backups in `PAYNOTE_BACKUP_DIR` are not
  touched.
- To clear workspace records but keep the signed-in account, use the Backup
  page's **Delete all data** action and type `DELETE` to confirm.
- `npm run build` remains the CI build. Use `build:full` for single-port
  production.
