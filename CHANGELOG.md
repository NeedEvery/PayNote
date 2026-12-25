# Changelog

All notable changes to PayNote are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-25

### Added

- Inline "New" account controls in the receipt, income, and expense forms that
  open the shared account editor and select the created account automatically.

### Changed

- Shared account, transfer, and history dialogs now live outside hidden route
  sections so they can be opened from any page.
- Self-hosted server requires Node.js 22+ and honors `PAYNOTE_HOST` / `HOST`
  for its listen address.
- Mobile finance table action cells keep status text on a single line and hide
  empty action cells consistently across striped rows.

### Fixed

- Inline account "New" buttons no longer appear unresponsive outside the
  Accounts page: the shared account dialog was nested inside the hidden
  `/accounts` route section, so `showModal()` could not display it.

### Removed

- "Manage accounts" hints/links and inline account "Edit" buttons from the
  receipt, income, and expense forms.

## [0.4.0] - 2026-12-23

### Added

- Shared, queued modal dialog service (`confirmDialog`, `alertDialog`,
  `promptDialog`) with tone-aware actions, focus restoration, and a single
  top-level `<dialog data-app-dialog>`, replacing native browser
  `confirm`/`prompt` across admin toggles, backup restore, finance and loan
  actions, receipt editing and verification, and settings.
- Security section in self-hosted settings for changing the account password.
- Mobile stacked-card column labels for finance tables, with empty action cells
  hidden on small screens.

### Changed

- Workspace switching uses the shared confirmation queue, disables Save while
  switching, keeps unsaved form edits intact on failure, and no longer marks the
  form dirty when toggling the profile radio.
- Profile switches roll back the local and server active-profile preference on
  failure, and database requests time out after 15 seconds instead of hanging.
- Mobile navigation initializes consistently for both user and admin sessions.
- Refreshed README with a project banner, screenshot, and license notice.

### Fixed

- Profile type toggle snapping back with no dialog when another modal was open:
  the standalone profile `<dialog>` could be left non-modal and invisible when
  `showModal()` was called while another dialog was already open.
- Duplicate or lost confirmations when multiple dialogs were requested in quick
  succession, now serialized by the shared dialog queue.
- Browser `[DOM]` console warning on the self-hosted password form: added a
  hidden `autocomplete="username"` field populated with the signed-in email for
  password-manager accessibility.

## [0.3.0] - 2026-12-23

### Added

- Public receipt verification for self-hosted installations: admin and per-receipt
  opt-in, opaque verification tokens, a rate-limited read-only API, printable
  verification QR codes, and a standalone `#/verify` status page.
- `PAYNOTE_PUBLIC_APP_URL` configuration for public verification links, with a
  verified request-origin fallback and CSP connect origins derived from config.

## [0.2.0] - 2026-12-18

### Added

- Dashboard period filter (today, this week, this month, this year, all time,
  or a custom range) that scopes the financial overview and cashflow chart.
- Dashboard income-vs-expense cashflow chart with a graceful fallback for older
  servers that do not return monthly breakdowns.
- Dashboard recent activity is now searchable, filterable by direction and
  status, paginated, and includes an Open action per transaction.
- Finance and account dialogs share a consistent header, footer, and icon
  treatment, with sticky actions and a mobile bottom-sheet layout.
- Regional tax presets with editable withholding rules, receipt tax snapshots,
  and a dedicated tax settings section.
- Reports page with KPI cards, multiple chart cards (cashflow, collections,
  categories, payment methods, contacts, properties, and balances), detailed
  breakdown tables, CSV export, and print output.
- Mobile stacked-card tables for transactions, contacts, properties, finance,
  loans, reports, receipt details, receipt payments, and admin audit logs. Cell
  labels are derived from table headers at runtime, including dynamic rows.
- Offline GitHub Pages deployment workflow and `start:full` build compatibility
  checks for self-hosted deployments.

### Changed

- Settings are organized into navigable sections for profile, contact details,
  branding, transaction defaults, tax, and appearance.
- Report summaries include monthly income and expense breakdowns.
- Income, expense, account, and transfer dialogs validate fields inline, disable
  submit while saving, reset state between opens, and show a live preview.
- Account history opens with loading and in-dialog error states and displays
  signed income and expense amounts.
- Modals now share a borderless overlay, blurred backdrop, subtle open
  animation, and a bottom-sheet layout at 700px with safe-area padding, 16px
  controls, and stacked full-width actions.
- Dialog overlays scroll when content exceeds the viewport, and panels are
  clamped so long finance forms stay scrollable on desktop and mobile.
- Mobile tables keep transaction dates and currency amounts on a single line.

### Fixed

- Restored settings and backup route sections after the reports redesign, so
  self-hosted sign-in and bootstrap continue into the workspace correctly.
- Deleting an already-removed admin user now succeeds as an idempotent request
  instead of returning a not-found error.
- Report markup keeps every data hook used by the report controller, including
  chart cards, filters, KPIs, and breakdown tables.

### Removed

- Unfinished Google Drive integration scaffolding, server endpoints, encrypted
  config storage, attachment UI, and setup documentation.

## [0.1.0] - 2026-11-03

### Security

- Enforced per-user workspace isolation on the self-hosted server
  (`workspace_id = user id`). All reads, writes, deletes, exports, restores, and
  backups are scoped to the authenticated account; cross-account record ids can
  no longer be read, modified, deleted, exported, or restored.
- Removed the mutable global `profile`; profile is now resolved per request and
  validated, so concurrent requests cannot leak profile state between users.
- Admin endpoints now require the caller's email to be listed in
  `PAYNOTE_ADMIN_EMAILS`; unauthorized calls return `403`.
- `PAYNOTE_CORS_ORIGIN=*` is refused (unsafe with credentialed cookies);
  request bodies are size-limited while streaming.
- Customer names are unique (case-insensitive) per workspace/profile on the server.

### Added

- Atomic, last-known-good encrypted persistence in the browser: dual OPFS slots
  with a manifest pointer, write-then-verify before commit, corruption detection
  (`DatabaseCorruptError`) instead of silently treating a damaged store as new,
  and no fallback to stale IndexedDB data when newer OPFS data exists.
- AES-256-GCM encrypted, per-workspace scheduled backups via
  `PAYNOTE_BACKUP_KEY` (runs asynchronously, never writes plaintext).
- Isolation and offline-durability regression tests.

### Changed

- UI wording now follows the runtime mode: self-hosted builds no longer claim
  records are "never uploaded" or stored "only in this browser" (sidebar note,
  dashboard storage card, settings, and foundation status).
- Server receipt create/update (including line items, details, and numbering) run
  in a single transaction.
- Backup export no longer issues one query per receipt (removed N+1).
- Added composite indexes for workspace/profile queries.

### Removed

- Offline↔self-hosted sync scaffolding: removed the always-empty `/api/sync/pull`
  route and the unused `change_log` table.
- Duplicate (shadowed) `ServerStore` methods and the unused `better-sqlite3` dependency.
- Dead code and unused exports across the app, domain, database, and service layers.

