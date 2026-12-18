# Google Drive integration setup

PayNote can store supporting documents in each signed-in user's own Google Drive.
It is optional and available only in self-hosted full-stack mode. Offline mode
has no server, no OAuth callback, and no Drive integration.

The integration uses OAuth 2.0 with PKCE and the minimum `drive.file` scope.
PayNote can access only Drive files it creates or opens. It cannot browse or
read unrelated files. OAuth tokens stay on the server and are encrypted at rest.

## Admin Panel configuration (recommended)

In self-hosted mode, configure Google Drive from **Admin → Google Drive** (`/#/admin/google-drive`):

1. Sign in as an admin.
2. Paste **Client ID**, **Client Secret**, and the exact **Redirect URI**.
3. Use **Validate** / **Test OAuth configuration**.
4. Click **Save configuration**.

Security/behavior notes:
- Client Secret is stored encrypted server-side in the PayNote DB and is never returned to the browser.
- `PAYNOTE_INTEGRATION_KEY` must be set in the server environment (env-only; not browser-configurable).
- DB config overrides `PAYNOTE_GOOGLE_*` env vars; clearing DB config falls back to env vars.
- Updating/clearing global config does not disconnect existing user connections and never deletes Google Drive files.

Environment-variable setup below remains supported as fallback.

## 1. Requirements

- A self-hosted PayNote server reachable over HTTPS.
  - `http://localhost` works for local development.
  - `http://LAN-IP` does not work reliably because browsers require a secure
    context for Web Crypto and OAuth redirects.
- A Google account that can grant Drive access.
- A Google Cloud project with the Drive API enabled.
- A stable `PAYNOTE_INTEGRATION_KEY` for encrypting OAuth tokens.

Use the same-origin full-stack build (`npm run build:full` + `npm run start:full`).
The OAuth callback redirects to a relative `/#/settings?drive=...`, so the host
handling `PAYNOTE_GOOGLE_REDIRECT_URI` must also serve the PayNote UI. A
split-origin frontend such as GitHub Pages is not currently supported for this
callback flow.

## 2. Google Cloud setup

1. Open Google Cloud Console and select or create a project.
2. Enable **Google Drive API**.
3. Configure the OAuth consent screen:
   - Choose **Internal** if this is a Google Workspace project, or **External**
     and add every test user explicitly.
   - Add an app name, user support email, and developer email.
4. Open **Credentials → Create Credentials → OAuth client ID**.
5. Choose **Web application**.
6. Add the exact callback URL under **Authorized redirect URIs**:

   ```text
   https://paynote.example.com/api/integrations/google/callback
   ```

   For local development:

   ```text
   http://localhost:8787/api/integrations/google/callback
   ```

   The value must match `PAYNOTE_GOOGLE_REDIRECT_URI` byte-for-byte, including
   scheme, hostname, port, path, and lack of a trailing slash.
7. Copy the **Client ID** and **Client secret**.

Do not add the client secret to the frontend bundle. It belongs only in the API
server environment.

## 3. PayNote server configuration

These variables are required:

```env
PAYNOTE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
PAYNOTE_GOOGLE_CLIENT_SECRET=your-client-secret
PAYNOTE_GOOGLE_REDIRECT_URI=https://paynote.example.com/api/integrations/google/callback
PAYNOTE_INTEGRATION_KEY=your-long-random-stable-secret
```

Generate a strong integration key:

```sh
openssl rand -base64 48
```

Optional:

```env
PAYNOTE_GOOGLE_DRIVE_SCOPE=https://www.googleapis.com/auth/drive.file
```

Only override the scope if you understand the result. The default is already the
minimum required scope. If you change it, the Google consent screen must allow
the new scope, and the user must grant it during connection.

Behind a reverse proxy or tunnel, also set:

```env
PAYNOTE_TRUST_PROXY=1
```

Set `PAYNOTE_SECURE_COOKIES=true` if the proxy does not send
`X-Forwarded-Proto: https`.

Environment values are read from the server process environment. The
`server/.env.example` file is a template; it is not automatically loaded unless
your process manager or container setup loads it.

## 4. Build and start

```sh
npm run build:full
npm run start:full
```

For development:

```sh
npm run dev:full
```

The server listens on `PORT` (default `8787`). On startup, migration v9 creates
these tables automatically:

- `google_drive_connections` — one encrypted connection per user workspace.
- `documents` — document metadata scoped by workspace and profile.

There is no separate migration command.

## 5. Connect Google Drive

1. Sign in to PayNote with a normal, active user account.
   - Admin accounts cannot access user workspace data.
   - Users with `password reset required` must reset their password first.
2. Open **Settings → Integrations → Google Drive**.
3. Confirm the page shows **Not connected** and the requested permission is
   `drive.file`.
4. Click **Connect Google Drive**.
5. Sign in to Google and approve the PayNote consent screen. Make sure
   continued/offline access is allowed; otherwise Google will not return a
   refresh token.
6. PayNote creates the Drive folders and redirects back to
   **Settings → Integrations** with **Google Drive connected** shown.

If the button says **Reconnect Google Drive**, the connection is revoked, in an
error state, or missing. Click it to repeat the OAuth flow.

## 6. Attach and manage documents

After connecting, attach documents from record pages (for example Transactions, Income, Expenses, Contacts, and Properties) while creating or editing a record.

Google Drive operations use the profile currently active in PayNote:

- Business profile → `PayNote/Business/...`
- Individual profile → `PayNote/Individual/...`

PayNote creates this folder tree on first use:

```text
PayNote/
  Business/
    Receipts/
    Invoices/
    Payments/
    Expenses/
    Contracts/
    Properties/
    Other Documents/
  Individual/
    Receipts/
    Payments/
    Expenses/
    Contracts/
    Other Documents/
```

Supported file types:

- PDF
- JPEG, PNG, WebP, HEIC, HEIF
- Plain text, CSV
- DOC, DOCX, XLS, XLSX

Maximum file size is **15 MB**.

Each attached document row shows file name, status, size, and upload time.
Actions:

- **Preview** — opens the file through an authenticated PayNote URL. Images and
  PDFs are served inline; other files download.
- **Download** — forces a download with the original sanitized file name.
- **Replace** — uploads a new file and updates the metadata. The old Drive file
  is deleted after a successful replacement; if deletion fails, the old file is
  left in Drive rather than silently deleting PayNote metadata.
- **Delete** — asks for confirmation, deletes the Drive file, and soft-deletes
  the PayNote metadata row.

Document statuses:

| Status | Meaning |
| --- | --- |
| `uploading` | Upload in progress. A retry while the row is still uploading reuses it. |
| `ready` | File exists in Drive and can be previewed/downloaded. |
| `failed` | Upload or replacement failed. The error message is shown in the row. |
| `missing` | Drive returned 404 when the file was opened; it was moved, deleted, or trashed outside PayNote. |
| `deleted` | Deleted from PayNote; no longer listed. |

Use **Refresh** to reload connection status and documents.

## 7. Disconnect and revoke

Click **Disconnect** in the integration card and confirm the prompt.

Disconnect:

- Attempts to revoke the Google grant, best-effort.
- Removes stored OAuth tokens from PayNote.
- Keeps uploaded document metadata and files in the user's Drive.

Reconnecting is required before further uploads or downloads. Existing files in
Drive are not automatically relinked when the Google account changes.

## 8. Storage and backups

- Document bytes are stored only in the connected Google Drive.
- SQLite stores document metadata and encrypted OAuth tokens, not file bytes.
- Each user is a separate workspace (`workspace_id = user id`); Business and
  Individual profiles are separate sub-scopes.
- Backups include document metadata when present, but never OAuth tokens.
- Backups do not include file bytes; keep the user's Google Drive as the file
  store.
- If `PAYNOTE_INTEGRATION_KEY` changes or is lost, stored tokens can no longer be
  decrypted. Users must reconnect.

## 9. Security notes

- OAuth client secret and access/refresh tokens remain server-side.
- Browser JavaScript never receives OAuth tokens.
- Files are private; PayNote never requests public Drive links.
- Preview/download endpoints require an authenticated PayNote session.
- Token encryption uses AES-256-GCM with a versioned envelope.
- OAuth `state` is signed/encrypted, expires after 10 minutes, and is tied to
  the signed-in user.
- Integration requests are limited by per-user rate limits.
- Connect, disconnect, upload, replace, and delete actions are written to the
  audit log.
- Set `PAYNOTE_DB_PATH` and `PAYNOTE_INTEGRATION_KEY` on persistent storage and
  restrict filesystem permissions.

## 10. HTTP API

These endpoints are used by the UI and can be called directly with the PayNote
session cookie:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/integrations/google/status` | Configuration and connection state. No tokens returned. |
| `POST` | `/api/integrations/google/connect/start` | Start OAuth. Body: `{ "profile": "business" \| "individual", "redirect": "/#/settings" }`. |
| `GET` | `/api/integrations/google/callback` | OAuth callback. Redirects back to the app. |
| `POST` | `/api/integrations/google/disconnect` | Revoke best-effort and clear stored tokens. |
| `GET` | `/api/documents?profile=...` | List document metadata for the profile. |
| `GET` | `/api/documents/:id?profile=...` | Get one document metadata record. |
| `POST` | `/api/documents/upload` | Multipart upload. Fields: `profile`, `relatedRecordType`, optional `relatedRecordId`, `file`. |
| `POST` | `/api/documents/:id` | Multipart replacement. Same fields as upload. |
| `GET` | `/api/documents/:id/content?profile=...` | Authenticated content proxy. Add `download=1` to force attachment. |
| `DELETE` | `/api/documents/:id?profile=...&confirm=1` | Delete Drive file and soft-delete metadata. |

All endpoints require an authenticated, active, non-admin user with password
reset completed. Cross-user or cross-profile access returns an error.

## 11. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Google Drive is available in self-hosted mode only` | Rebuild with `npm run build:full` and serve through `npm run start:full`. |
| `Google Drive is not configured on this server` | Set the three `PAYNOTE_GOOGLE_*` variables and restart the API. |
| `PAYNOTE_INTEGRATION_KEY is not configured` | Set a stable key, restart, then reconnect. |
| Google shows `redirect_uri_mismatch` | The callback URL does not exactly match the Authorized redirect URI in Google Cloud. |
| `Google did not return offline access` | Approve continued access; add the Google account as a test user if the app is unpublished. |
| `Google Drive permission was not granted` | Approve the `drive.file` scope during reconnect. |
| `Google Drive is not connected. Reconnect to continue.` | Tokens were removed by disconnect or the grant was revoked. Reconnect. |
| `This file type is not allowed` | Use one of the supported MIME types listed above. |
| `File is too large` | Use a file of 15 MB or less. |
| `File is missing in Google Drive` | The file was moved, deleted, or trashed outside PayNote. Upload or replace it again. |
| After OAuth, the browser lands on the API host without the PayNote UI | Split-origin deployment is not supported for this callback. Use the same-origin full-stack build. |

## 12. Verification

Automated verification:

```sh
npm run typecheck
npm run lint
npm test
npm run server:test
npm run build
```

`npm run server:test` exercises the OAuth callback, encrypted token storage,
upload, list, content, replace, delete, profile isolation, and disconnected
states against a local fake Google endpoint. It does not prove real Google
account behavior.

Before production use, perform a manual end-to-end check with a real authorized
test account:

1. Connect from Settings.
2. Verify PayNote folders appear in the expected Google Drive account.
3. Upload a PDF and an image.
4. Preview and download both.
5. Replace one file and confirm the old file is removed from Drive.
6. Delete a file and confirm it is removed from Drive and PayNote.
7. Disconnect, confirm token access fails, then reconnect.
8. Repeat the upload under both Business and Individual profiles and confirm
   the folder separation.
