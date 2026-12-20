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

