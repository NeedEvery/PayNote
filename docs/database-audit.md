# PayNote — Database Architecture & Data-Flow Audit

> **Resolution status (updated):** All Critical/High findings have been
> implemented and covered by tests:
> - C1/C2 per-user workspace isolation (`workspace_id = user id`), legacy
>   reassignment, profile validated per request — `server/src/store.ts`,
>   `server/src/db.ts`, `server/src/index.ts`.
> - C3 offline↔sync scaffolding removed (`/api/sync/pull`, `change_log`).
> - C4/H2 AES-256-GCM encrypted per-workspace scheduled backups.
> - H1 offline dual-slot atomic persistence + `DatabaseCorruptError`.
> - H3 duplicate methods removed; H4/H5 transactions + restore safety.
> See `CHANGELOG.md` and `todo.md` for the full list.

Read-only analysis at the time it was written. References use `path:line`.

---

## 1. Architecture at a glance

PayNote has **only two runtime modes** — there is no separate "online" mode and **no offline↔cloud sync**:

```
APP_MODES = ['offline', 'selfhosted']       src/services/app-mode.ts:1,5
default = 'offline'                          src/services/app-mode.ts:5

createDataStore()                            src/services/database.ts:18
 ├─ mode === 'selfhosted' → RemoteDataStore  src/services/database.ts:21-24
 └─ else                  → SqliteClient     src/services/database.ts:27
```

```
OFFLINE MODE
  UI (src/app/*) → services/* → SqliteClient ──postMessage──▶ sqlite.worker
      in-memory SQLite-WASM (:memory:) ──sqlite3_js_db_export──▶ AES-256-GCM
      ──▶ OPFS  paynote-secure/paynote.sqlite.enc   (preferred)
          or IndexedDB  paynote-secure / database / main  (fallback)
      PIN (localStorage) ─PBKDF2(150k)▶ KEK ─unwraps▶ 256-bit data key

SELF-HOSTED MODE  (a.k.a. "online")
  UI → RemoteDataStore ──POST /api/db──▶ index.ts dispatchDb
                                   ──▶ ServerStore ──▶ node:sqlite DatabaseSync
                                        file PAYNOTE_DB_PATH (WAL)
      browser auth: scrypt + sha256 session (HttpOnly cookie)
```

Key technologies: SQLite-WASM/OPFS/AES-GCM in the browser; `node:sqlite` `DatabaseSync` (WAL) on the server. Server backups are plaintext JSON.

---

## 2. Mode comparison

| Aspect | Offline | Self-hosted |
|---|---|---|
| DB engine | SQLite-WASM, in-memory working copy | `node:sqlite` `DatabaseSync` (file, WAL) |
| Persistence | Full DB exported + encrypted per mutation → OPFS/IDB (`sqlite.worker.ts:426-451`) | Server SQLite file `PAYNOTE_DB_PATH` |
| Encryption at rest | AES-256-GCM, full DB (`crypto.ts`) | **None** (plaintext SQLite) |
| Auth | PIN → PBKDF2 → unwrapped data key (`pin.ts`) | Email/password scrypt + session cookie (`auth.ts`) |
| Identity/isolation | Per-`profile` column only | **None** — global `profile`, hardcoded `workspace_id='default'` (`store.ts:42,49-53`) |
| User scoping | N/A (single device) | **Absent** (shared store, all users same data) |
| Sync | N/A | **No push; `/api/sync/pull` always empty** (`index.ts:142-153`) |
| Backups | Encrypted blob already in OPFS/IDB | Plaintext JSON, scheduler (`backup-scheduler.ts:14-24`) |
| Storage location label | `IndexedDB · paynote-secure/database` (`constants.ts`) | absolute server path returned in `init` |

---

## 3. Data-flow traces

### Offline write path (create/update/delete)
1. UI calls repository in `src/app/*` → `src/services/*` → `getDatabaseClient()` → `SqliteClient` (`database.ts:30-38`).
2. `SqliteClient` posts RPC to worker; `requestQueue` serializes (`sqlite.worker.ts:433+`; protocol in `protocol.ts`).
3. Repo mutates in-memory SQLite inside an `IMMEDIATE` transaction.
4. Worker `persistDatabase()` exports the **entire DB**, AES-GCM encrypts with AAD `paynote:database:v1`, writes full ciphertext to OPFS, else IDB (`sqlite.worker.ts:444-446`; `encrypted-store.ts:345-361`). Writes serialized via `persistQueue` (`:437-450`).

### Offline read/unlock path
1. PIN gate → PBKDF2 → unwrap data key (`pin.ts`).
2. `initializeDatabase()` reads stored blob, decrypts, `sqlite3_deserialize` into `:memory:`, runs migrations + integrity checks, re-persists if changed (`sqlite.worker.ts:183-249`).
3. Queries run directly against the in-memory DB.

### Self-hosted write path
1. UI → `RemoteDataStore` → `POST /api/db {method,params}` (`index.ts:132-140`).
2. `dispatchDb` → `ServerStore` method (`index.ts:173-176`).
3. `ServerStore` mutates `node:sqlite` file under `workspace_id='default'` + mutable `this.profile` (`store.ts`).
4. No client-side encryption; data is authoritative on the server.

### Sync path
- `/api/sync/pull` reads `change_log` (`index.ts:142-153`) but **nothing ever writes `change_log`** (it is only `DELETE`d at `store.ts:489/595`). The client has zero sync/push code (grep of `src/` found none). → **No synchronization exists.**

---

## 4. Findings

### CRITICAL

**C1 — No per-user data isolation (self-hosted).** `ServerStore` is a single shared instance; `workspace_id` is hardcoded `'default'` everywhere and `profile` is mutable global state (`store.ts:39-53`). All authenticated users read/write the same records. This directly contradicts `docs/hosting-homedroid.md` ("scoped to each signed-in user").

**C2 — Cross-request profile bleed.** `this.profile` is set by whichever client last called `init` (`store.ts:49-53`, `index.ts:175-176`). Two users/tabs with different profiles will write into each other's profile; each `/api/db` call runs with the last-set global profile. Data corruption + isolation breach.

**C3 — No offline↔online sync.** `change_log` is never populated; `/api/sync/pull` always empty; no client sync path; no conflict resolution, retries, or dedup anywhere. Offline and self-hosted are disjoint silos (`index.ts:142-153`; `store.ts:489/595`; no matches in `src/`).

**C4 — `/api/admin/backup` is broken.** The live `backupDatabaseSnapshot` references `fs` and `path` (`store.ts:605-611`) but `store.ts` imports neither (imports end at `store.ts:1-4`). The route (`index.ts:155-164`) throws `ReferenceError: fs is not defined`, surfaced as a 400.

### HIGH

**H1 — Silent offline data loss on partial/corrupt OPFS.** `readFromOpfs` treats any parse failure not containing "damaged" as `null` (`encrypted-store.ts:285-291`), then falls back to IndexedDB (`:331-339`). If OPFS was the only store ever written (`writeStoredDatabase` returns after OPFS success, `:349-358`, never also writing IDB), a partially written file → no fallback → fresh empty DB created and persisted ⇒ data loss. If a stale IDB snapshot exists, it silently rolls back data. No checksum/atomic-write/backup-before-overwrite.

**H2 — Server backups unencrypted + global-profile leak.** `backup-scheduler.ts:14-24` writes plaintext JSON (PII) via synchronous `fs.writeFileSync`, runs immediately at startup then on interval, and captures only the current global `profile`. Blocking I/O + at-rest exposure + cross-user/profile leakage.

**H3 — Duplicate method definitions (dead code, edit hazard).** `getReportSummary`, `deleteAllData`, `backupDatabaseSnapshot`, `exportBackup`, `restoreBackup` are defined twice; the second silently overrides the first (`store.ts:457/563`, `483/589`, `499/605`, `508/614`, `529/635`). The first `restoreBackup` (529) uses different `INSERT OR REPLACE/IGNORE` logic than the effective one (635). Future edits to the wrong copy have no effect.

**H4 — Non-transactional receipt writes.** `createReceipt`/`updateReceipt` insert the receipt then call `replaceReceiptChildren` outside a transaction, so a mid-write failure leaves a partial receipt. Receipt-number sequence increments are not transactional with the insert (gaps / potential UNIQUE collision under concurrency).

**H5 — Server customer uniqueness not enforced.** `createCustomer` (`index.ts:193-194`, `store.ts:147-160`) never calls `isCustomerNameTaken`, unlike offline. Duplicate customer names are allowed server-side.

### MEDIUM

**M1 — CORS `'*'` footgun.** If `PAYNOTE_CORS_ORIGIN='*'`, credentialed cross-origin requests are allowed (allow-credentials + `SameSite=None`), enabling cross-site data access (`security.ts`, `http.ts`).

**M2 — Request body size checked after full buffering.** `readJson` buffers the whole body then enforces the 5 MB cap → memory-exhaustion DoS (`index.ts`/`http.ts`).

**M3 — Server missing indexes.** `server/src/db.ts` indexes only `change_log` and receipts workspace/updated. No indexes on `customers(workspace_id,profile)`, `properties(...)`, `receipts(profile,...)`, `receipt_details`, `receipt_items` → full scans; `exportBackup` also does N+1 (`getReceipt` per id, `store.ts:618`).

**M4 — O(DB size) write amplification offline.** Every mutation exports + encrypts + rewrites the entire DB (`sqlite.worker.ts:444-446`) with base64/JSON overhead (`encrypted-store.ts:320-328`). Grows unbounded with data.

**M5 — Restore "replace" semantics incomplete.** Replace does not clear `audit_logs`; settings are upserted rather than replaced; sequences are max-merged (`store.ts:659-668`; client analogue in `src/db/backup.ts`). Offline merge uses last-writer-wins on `id` regardless of `updatedAt` (no conflict logic).

**M6 — `better-sqlite3` declared but unused.** `server/package.json` depends on it; code uses `node:sqlite`. Docker uses `node --experimental-strip-types` on Node 22.

**M7 — Rate limiter in-memory only / unbounded.** Resets on restart, per-process; `Map` never evicted (`security.ts`). Open registration is only rate-limited.

**M8 — Unused soft-delete/`change_log` scaffolding.** `deleted_at` and `change_log` exist in schema but deletes are hard deletes and no change rows are written (`server/src/db.ts`, `store.ts`), signaling an unfinished sync design.

### LOW

- Absolute `databasePath` disclosed in `init`/`health` responses (`store.ts:55-57`).
- `/api/admin/backup` is any-authenticated-user, not admin (`index.ts:155`).
- Same-origin check bypassable for requests without `Origin`; relies on JSON content-type.
- Offline PIN-record loss (cleared `localStorage`) makes data unrecoverable by design (`pin.ts` / `pin-gate.ts`).
- Client `deleteAllData` has no profile filter (documented behavior, but dangerous).

---

## 5. Prioritized recommendations

**Critical (do first)**
1. Add real per-user scoping: thread the authenticated `user.id` into `ServerStore`, replace hardcoded `'default'` with a user/workspace key, and eliminate the global `profile` (make profile a per-request parameter). Migrate existing rows.
2. Either implement sync end-to-end (write `change_log` on every mutation, add `/api/sync/push`, client outbox + conflict policy) or explicitly document/disable it and deprecate `change_log`.
3. Fix `/api/admin/backup` import bug and exercise it in tests.

**High**
4. Make offline persistence atomic + redundant: write-then-rename / temp file, verify integrity/checksum before overwrite, keep a last-known-good copy; never silently fall back to stale IDB.
5. Encrypt server backups; snapshot per-user/workspace; move pruning/writing off the event loop.
6. Remove duplicate methods (keep the effective ones) and delete dead code.
7. Wrap receipt create/update + children + sequence bump in one transaction; enforce customer uniqueness server-side.

**Medium**
8. Restrict/validate CORS (reject `'*'` with credentials); enforce body size during streaming.
9. Add server indexes; remove N+1 in `exportBackup`.
10. Consider incremental/blob-diff offline persistence instead of full re-encrypt per mutation.
11. Add eviction/expiry to rate limiter; remove unused `better-sqlite3`.

**Low**
12. Stop leaking absolute DB path; gate admin backup on an admin role; document offline PIN-loss risk.

---

## 6. Test plan

1. **User isolation (C1/C2):** two authenticated users, different profiles, concurrent `/api/db` calls; assert no cross-read/write and no profile bleed.
2. **Sync (C3):** verify `change_log` populated on CRUD; `/api/sync/pull?since` returns ordered deltas; add push + client replay tests (or assert sync is disabled by design).
3. **Admin backup (C4):** call `/api/admin/backup`, assert SQLite snapshot produced.
4. **Offline durability (H1):** simulate truncated/partial OPFS write with empty IDB → assert no silent data loss (expect explicit damaged-DB error / recovery from backup).
5. **Backup confidentiality (H2):** assert backups encrypted; multi-user run → no cross-workspace content; verify non-blocking behavior.
6. **CRUD regression:** offline + self-hosted create/update/delete for customers, properties, receipts; totals/reports; receipt-number sequencing.
7. **Restore:** merge vs replace, checksum mismatch rejection, cross-profile ID rejection, audit/settings/sequence semantics.
8. **Auth/security:** session expiry, CSRF/CORS matrix, rate-limit, registration abuse, oversized body.
9. **Performance:** seed large dataset → measure per-mutation persist and backup time; confirm indexes used.
10. **Migration:** fresh DB and v1→v3 upgrade; `PRAGMA quick_check` + FK integrity after import.
