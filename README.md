# Metaly

Local-first study planning app for Windows, with Android planned next. It helps organize subjects, tasks and review sessions in a calendar with day, week, month and agenda views, drag and drop scheduling, semi-automatic rescheduling of overdue tasks, spaced reviews and an optional Pomodoro timer linked to tasks.

## Architecture

TypeScript end to end in an npm workspaces monorepo:

- `packages/core`: pure domain logic with no runtime dependencies
- `packages/protocol`: shared sync contracts validated with Zod
- `apps/api`: Cloudflare Worker with Hono, Better Auth, Drizzle and PostgreSQL on Neon
- `apps/desktop`: Tauri v2, React, Vite and Tailwind CSS

Data is local-first: the desktop app keeps a per-account SQLite store and an offline queue, then syncs with field-level merge, tombstones and idempotent operations. A Durable Object per user sequences pushes and notifies connected clients over WebSocket.

## Development

```powershell
npm install
npm test
npm run typecheck
cd apps\desktop
npm run tauri dev
```

Backend deployment and required secrets are documented in `apps/api/README.md`. Secrets are never committed; they live in Wrangler secrets and local untracked files. The deployed Worker still carries the legacy internal name `focusmind-api`; the product name is Metaly.

## Documentation

Product specification, domain glossary and architecture decision records live in `docs/`.
