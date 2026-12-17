# Changelog

All notable changes to PayNote are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Dashboard period filter (today, this week, this month, this year, all time,
  or a custom range) that scopes the financial overview and cashflow chart.
- Dashboard income-vs-expense cashflow chart with a graceful fallback for older
  servers that do not return monthly breakdowns.
- Dashboard recent activity is now searchable, filterable by direction and
  status, paginated, and includes an Open action per transaction.
- Finance and account dialogs share a consistent header, footer, and icon
  treatment, with sticky actions and a mobile bottom-sheet layout.

### Changed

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

