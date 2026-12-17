# CordonOps Operator Console (frontend)

React 19 + TypeScript + Vite UI for the CordonOps incident-response backend.

## Commands

Run from this directory (`frontend/`):

| Command | Purpose |
| --- | --- |
| `npm ci` | Install dependencies from `package-lock.json` |
| `npm run dev` | Start the Vite dev server (proxies `/api` to the backend) |
| `npm run build` | Type-check (`tsc -b`) and build to `dist/` |
| `npm run lint` | Run oxlint |
| `npm test` | Run Vitest unit tests |

From the repository root, `make frontend-dev`, `make frontend-build`, `make frontend-lint`, and `make frontend-test` run the same commands.

## Layout

- `src/api/` — typed REST client and React Query hooks. Network errors currently fall back to bundled sample data (see `docs/REMEDIATION_PLAN.md`, item 8).
- `src/pages/` — screens (incident list/detail, approvals, alerts, topology, memory, scorecard, budget).
- `src/lib/role.ts` — the operator/viewer role is a **UI-only** setting. The backend currently trusts the `X-Actor` header; it is not an authentication boundary.
- `src/landing/` — the public landing page.

## Environment

The Vite dev server proxies `/api`, `/health`, and `/ready` to the backend at `127.0.0.1:8001` (see `vite.config.ts`). Do not hard-code `localhost` in browser code; use relative `/api` URLs.
