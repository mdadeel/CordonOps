# CordonOps console (frontend)

React 19 + TypeScript + Vite console for the CordonOps incident-response API.
See the [root README](../README.md) for the product overview.

## Requirements

- Node.js `^22.12.0 || ^24 || >=26` (see `.nvmrc`; `nvm use` picks it up)
- npm (the lockfile is `package-lock.json`, so use `npm ci`)

## Scripts

| Command | What it does |
|---|---|
| `npm ci` | Install the exact locked dependencies |
| `npm run dev` | Vite dev server on http://localhost:5173 |
| `npm run lint` | oxlint |
| `npm run typecheck` | `tsc -b` over the app and the Vite config |
| `npm test` | Vitest unit tests (`src/**/*.test.ts`) |
| `npm run build` | Type-check and produce a production build in `dist/` |
| `npm run preview` | Serve the production build locally |

CI runs lint, typecheck, test and build on every pull request.

## Backend proxy

In development, Vite proxies `/api`, `/health` and `/ready` to the backend at
`http://127.0.0.1:8001` (see `vite.config.ts`). Start the API first, from `backend/`:

```bash
uvicorn cha_bagan.main:app --port 8001 --reload
```

If the API is unreachable, the console falls back to bundled sample data so the UI
still renders.

## Dev server host

The dev server binds to `localhost` only. To reach it from another device or a
sandbox preview, opt in with environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `CONSOLE_DEV_HOST` | `localhost` | Interface to listen on, e.g. `0.0.0.0` |
| `CONSOLE_DEV_ALLOWED_HOSTS` | empty | Comma-separated extra allowed hosts, e.g. `.e2b.app` |

Set them in your shell when starting the dev server. They are read from
`process.env` by `vite.config.ts` only; they deliberately do not use the `VITE_`
prefix, so Vite never exposes them to the browser bundle.
