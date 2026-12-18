# PayNote Server (Self-Hosted)

Minimal Vaultwarden-style backend for PayNote (self-hosted edition).

## Run (Node 22+)

```sh
cd server
cp .env.example .env
npm run dev
```

From the repo root:

```sh
npm run dev        # UI only (offline, http://127.0.0.1:5173)
npm run server:dev # API only (http://127.0.0.1:8787)
npm run dev:full   # UI + API together (UI on 5173, API on 8787)
```

## Bootstrap admin

```sh
npm run admin:bootstrap
```

Creates an admin if none exists (default `admin@paynote.local`, random password printed once). Override with `--email=... --name=... --password=...`; use `--force` to create another admin.

## Docker

```sh
docker compose -f server/docker-compose.yml up --build
```

## Single deployment (Homedroid / one process host)
Build UI in self-hosted mode, then serve the UI and API from one process and one port:

```sh
npm run build:full
npm run start:full
```

`start:full` listens on `PORT` (default `8787`) and handles static files from
`dist/` plus `/api/*` on the same origin, so only one port needs exposing.
`PORT` overrides the production port. Self-hosted builds use same-origin `/api`
by default; set `PAYNOTE_API_BASE` only for a split-origin frontend.

Before listening, `start:full` checks that `dist/index.html` exists and that the
build metadata in `dist/paynote-build.json` says `selfhosted` with no API base.
It refuses to start with an offline or split-origin UI unless
`PAYNOTE_ALLOW_OFFLINE_BUILD=1` is set.

On Android where the native `guchho` binaries cannot run, use:

```sh
PAYNOTE_MODE=selfhosted npm run build:deploy
npm run start:full
```

Production commands:

- `npm run build:full` — typecheck + selfhosted same-origin production build.
- `npm run start` — UI only (default `PORT` `3000`); proxies `/api/*` when
  `PAYNOTE_API_ORIGIN` is set.
- `npm run start:server` — API only (default `PORT` `8787`).
- `npm run start:full` — UI and API together on one port (default `8787`).

Persistent storage: keep `PAYNOTE_DB_PATH` (and optional `PAYNOTE_BACKUP_DIR`) on a mounted volume.
HTTPS: terminate TLS at your reverse proxy and set `PAYNOTE_SECURE_COOKIES=true`.

## Reset the server database

Stop `npm run start:full` first. This deletes the full SQLite database
(`PAYNOTE_DB_PATH`, default `./data/paynote.sqlite`) plus its `-wal`, `-shm`,
and `-journal` files. Users, sessions, and every workspace record are removed;
the next server start recreates an empty database.

```sh
npm run db:reset -- --dry-run  # show what would be deleted
npm run db:reset               # prompts for "reset"
npm run db:reset -- --yes      # non-interactive (scripts/CI)
```

Backups in `PAYNOTE_BACKUP_DIR` are not changed. To clear workspace records but
keep the signed-in account, use the Backup page's **Delete all data** action
instead; in self-hosted mode it asks you to type `DELETE`.

## Endpoints
- `GET /api/health`
- `GET /api/auth/session` (public session probe: `{ authenticated, user }`)
- `POST /api/auth/register` `{ "email": "...", "password": "..." }`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/db` (auth required) DataStore RPC `{ "method": "...", "params": ..., "profile": "business" | "individual" }`
- `POST /api/admin/backup` (**admin only**, email in `PAYNOTE_ADMIN_EMAILS`) DB snapshot via `VACUUM INTO` (needs `PAYNOTE_BACKUP_DIR`)

There is no offline↔self-hosted sync. `/api/sync/pull` and the unused
`change_log` table were removed.

## Security / deploy notes
- Each account is an isolated workspace (`workspace_id = user id`); `profile`
  (business/individual) is a sub-scope. A user can never read, modify, delete,
  export, or restore another account's records, even by knowing record ids.
- Use HTTPS in production (reverse proxy/Caddy/Nginx/Tailscale/Cloudflare Tunnel). Set `PAYNOTE_SECURE_COOKIES=true` if the proxy does not send `X-Forwarded-Proto: https`.
- Cookies are `HttpOnly` + `SameSite=Lax`; POST API requests reject cross-site `Origin` headers. `PAYNOTE_CORS_ORIGIN=*` is refused because it is unsafe with credentialed requests — set an explicit origin instead.
- Behind a reverse proxy or tunnel, set `PAYNOTE_TRUST_PROXY=1` so `X-Forwarded-Host` is used for same-origin checks and `X-Forwarded-For` for client IPs.
- Single-origin deploy: `scripts/full.mjs`/`npm run start:full` serves the UI and API from one process and one port; the service worker never caches `/api/*`.
- Encryption at rest: place `PAYNOTE_DB_PATH` on an encrypted disk/volume; restrict permissions; never log secrets.
- SQLite DB: `PAYNOTE_DB_PATH` (default `./data/paynote.sqlite`).
- Automatic backups: set `PAYNOTE_BACKUP_DIR` and `PAYNOTE_BACKUP_KEY`. Backups are written as AES-256-GCM encrypted (`.json.enc`) files, one per workspace/profile, on startup and on the configured interval. Without `PAYNOTE_BACKUP_KEY` the scheduler refuses to write (never writes plaintext PII). Manual DB-native snapshot: `POST /api/admin/backup` (admin only).
- Admin allowlist: `PAYNOTE_ADMIN_EMAILS=you@example.com,ops@example.com` (comma-separated). Leave unset to disable admin endpoints.

## Google Drive integration (optional)

Full setup and usage guide: [Google Drive integration setup](../docs/google-drive-setup.md).

PayNote can store document bytes in each signed-in user's own Google Drive. It
uses OAuth 2.0 with PKCE and the minimum `drive.file` scope, keeps client secrets
and tokens server-side, and encrypts refresh/access tokens at rest with
`PAYNOTE_INTEGRATION_KEY`.

Google Cloud setup:
1. Enable the Google Drive API for a Cloud project.
2. Configure the OAuth consent screen (Internal, or test users for testing).
3. Create an OAuth client ID of type **Web application**.
4. Add the exact callback URL, for example `https://paynote.example.com/api/integrations/google/callback`.
5. Set `PAYNOTE_GOOGLE_CLIENT_ID`, `PAYNOTE_GOOGLE_CLIENT_SECRET`,
   `PAYNOTE_GOOGLE_REDIRECT_URI`, and `PAYNOTE_INTEGRATION_KEY` on the API server.
6. Restart the server. Migration v9 creates `google_drive_connections` and
   `documents` automatically at startup; no separate migration command is needed.

Users connect from **Settings → Integrations → Google Drive**. PayNote creates
`PayNote/Business/...` and `PayNote/Individual/...` folders in the connected
Drive. OAuth tokens are never exposed to browser JavaScript, and document files
are never made public. Backups include document metadata but never OAuth tokens.

## GitHub Pages frontend (split-origin)

The frontend is deployed separately to GitHub Pages (`.github/workflows/deploy.yml`)
while this API and its SQLite data stay on Homedroid. To let the Pages app call
the API:

- Set `PAYNOTE_CORS_ORIGIN` to the frontend origin, scheme + host only (no path,
  no trailing slash): `PAYNOTE_CORS_ORIGIN=https://code-hemu.github.io`.
- Set `PAYNOTE_SECURE_COOKIES=true` when the API is behind HTTPS.
- With `PAYNOTE_CORS_ORIGIN` set, cross-origin `POST`s from that origin are
  allowed and the session cookie is issued as `SameSite=None; Secure`, so the
  GitHub Pages frontend can authenticate against the API. Without it the server
  keeps its same-origin-only `SameSite=Lax` behavior.

Applying these means updating the API's env and restarting it once. The frontend
workflow only builds and deploys Pages; it never builds, ships, or restarts this
server, and SQLite/user data never leave Homedroid.

## Reverse proxy (Caddy)
```caddy
paynote.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

## Reverse proxy (Nginx)
```nginx
server {
  listen 443 ssl http2;
  server_name paynote.example.com;
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
}
```

## Cloudflare Tunnel / Tailscale

Point the tunnel at the single production port:

```sh
npm run start:full
cloudflared tunnel --url http://127.0.0.1:8787
```

or

```sh
tailscale serve --bg http://127.0.0.1:8787
```

Set `PAYNOTE_TRUST_PROXY=1` so the same-origin check uses
`X-Forwarded-Host` and rate limiting uses `X-Forwarded-For`. The tunnel handles
TLS; the server still serves both the UI and `/api/*` on `8787`.
