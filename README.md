# PayNote

Simple receipts and organized payments. PayNote is a browser-based workspace for tracking transactions, income, expenses, contacts, properties, and reports.

## Modes

- **Offline**: local browser workspace, no server required.
- **Self-hosted (full stack)**: server-backed accounts and admin controls, with optional Google Drive integration for supporting documents.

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

## Google Drive (self-hosted, optional)

Configure Google OAuth from **Admin → Google Drive** (`/#/admin/google-drive`). The admin page includes configuration validation/testing and a setup guide. See [Google Drive integration setup](docs/google-drive-setup.md).

## Documentation

- [Google Drive integration setup](docs/google-drive-setup.md)
- [Self-hosted hosting](docs/hosting-homedroid.md)
- [Database audit](docs/database-audit.md)
- [Server API and deployment notes](server/README.md)
