# PayNote

Simple receipts and organized payments. PayNote is a browser-based workspace for tracking transactions, income, expenses, contacts, properties, and reports.

## Modes

- **Offline**: local browser workspace, no server required.
- **Self-hosted (full stack)**: server-backed accounts and admin controls.

## Quick start

```sh
npm install
npm run dev
```

## Build

```sh
npm run build
```

Self-hosted full stack:

```sh
npm run build:full
npm run start:full
```

## Public receipt verification (self-hosted)

Self-hosted installations can print a QR code that verifies a receipt against
the server database. Both controls must be enabled:

1. An administrator enables **Public receipt verification** in Admin settings.
2. The receipt owner enables **Publicly visible** on the receipt detail view.

Configure the public base URL used in QR codes with `PAYNOTE_PUBLIC_APP_URL`:

```sh
PAYNOTE_PUBLIC_APP_URL=https://pay.example/app
```

When unset, the server falls back to the verified request origin. Only issued,
self-hosted receipts with a verification token and the visibility opt-in produce
a verification QR. Offline installations never produce one. Legacy share links
remain readable but are explicitly labeled as unverified local copies.

The read-only verification API is rate limited and returns only allowlisted
display fields; internal IDs, private references, and contacts are never exposed.


## Production deployment (persistent data)

`npm run start:full` starts the production server (single port: static `dist/` + `/api/*`) and uses persistent storage.

```sh
npm run build:deploy
npm run start:full
```

### Persistent storage (`PAYNOTE_DATA_DIR`)

Set `PAYNOTE_DATA_DIR` to a persistent location (volume/disk outside app releases). Default: `./data`.

Layout (auto-created on first safe startup):

```text
data/
  .initialized              # written only after successful DB init/validation
  database/paynote.sqlite   # SQLite DB (WAL sidecar files may appear)
  uploads/
  backups/
  logs/
```

Optional: `PAYNOTE_DB_PATH` points to an explicit SQLite file path (must be persistent). For existing installs using legacy `./data/paynote.sqlite`, PayNote keeps using it automatically.

**Rules**
- Keep `data/` outside `dist/` and deployment artifacts.
- `npm run build:deploy` cleans/builds only `.guchho`/`dist`; it never deletes `PAYNOTE_DATA_DIR`.
- Redeploys/restarts reuse the existing DB. Existing users/transactions/contacts/receipts remain intact.
- If DB is missing but `.initialized` exists, startup fails safely (no empty replacement DB). Restore the DB from backup.
- If DB is corrupted/unreadable, startup fails safely (no automatic reset).
- Pending migrations run transactionally; a pre-migration SQLite `VACUUM INTO` backup is created before applying migrations.

### Backups

- Admin/manual snapshot: `POST /api/admin/backup` requires `PAYNOTE_BACKUP_DIR`.
- Automatic encrypted workspace backups: set `PAYNOTE_BACKUP_DIR` and `PAYNOTE_BACKUP_KEY`.
- Restore: stop server, restore the SQLite file (and `-wal/-shm` only if from the same consistent snapshot set) to `PAYNOTE_DB_PATH`/data database path, then start server.

### Homedroid / Linux example

```sh
export NODE_ENV=production
export PORT=8787
export HOST=0.0.0.0
export PAYNOTE_DATA_DIR=/data/paynote
export PAYNOTE_BACKUP_DIR=/data/paynote/backups
export PAYNOTE_BACKUP_KEY='replace-with-long-random-secret'
export PAYNOTE_PUBLIC_APP_URL='https://your-domain.example/'

npm ci
npm run build:deploy
npm run start:full
```

For updates: pull code, run `npm run build:deploy`, restart `npm run start:full` (same `PAYNOTE_DATA_DIR`). Do not delete the data directory.
