# Remediation Plan — Repository Review Findings

This plan turns the review findings into ordered work items. Each item lists the
files involved, the change, how it is verified, and its status on this branch.

Priority order follows the review: security and data integrity first, then
correctness, then CI and documentation.

## Status legend

- **Done** — implemented on this branch with tests.
- **Partial** — mitigated here; a larger follow-up remains (noted).
- **Deferred** — needs a design decision or a larger change; see "Open decisions".

## Work items

### P1 — Access control and audit integrity

| # | Finding | Files | Change | Verification | Status |
|---|---------|-------|--------|--------------|--------|
| 1 | Viewer/operator roles are client-asserted (`actor` string) | `backend/src/cha_bagan/api/routes.py`, `main.py`, `api/chanin_extras.py` | Not changed in this pass. Real fix is server-side authentication (token per role). | — | **Deferred** (see open decision A) |
| 2a | `POST /api/alerts/ingest` has no role check | `backend/src/cha_bagan/api/routes.py` | Accept `X-Actor`/`actor` and apply `_require_operator`, matching other mutating routes. | New test: viewer gets 403, no state change | **Done** |
| 2b | `POST /api/demo/reset` deletes the audit log and kill-switch state | `backend/src/cha_bagan/adapters/persistence/sqlite.py`, `routes.py` | Keep `audit_log` on reset; refuse reset when `APP_ENV` is `production`. | New tests: audit rows survive reset; reset returns 403 in production | **Done** |

### P2 — Correctness

| # | Finding | Files | Change | Verification | Status |
|---|---------|-------|--------|--------------|--------|
| 3 | Worker and API resolve the database path differently (`DATABASE_URL` ignored by worker) | `backend/src/cha_bagan/config.py`, `api/service.py`, `worker/loop.py` | Move the path resolver into `config.py`; API and worker both call it. | New test: with only `DATABASE_URL` set, both resolve the same file | **Done** |
| 4 | Idempotency key stuck `in_progress` forever after a crash | `backend/src/cha_bagan/adapters/persistence/sqlite.py`, `api/service.py` | Optional lease on `claim_idempotent`. Only the execute path uses it, so agent budget slots (which must never expire) are unaffected. Stale claims are taken over. | New tests: stale claim is taken over; fresh claim is not; budget-style claim without lease never expires | **Done** |
| 11 | Kill switch checked before the idempotency claim, not re-checked after | `backend/src/cha_bagan/api/service.py` | Re-check the kill switch after the claim, inside the guarded section. | New test: switch flipped after the first check is still refused | **Done** |
| 10 | Alert groups read-modify-write without a transaction | `backend/src/cha_bagan/api/routes.py` | Not changed. Needs a dedicated table or a transactional update. | — | **Deferred** (open decision C) |

### P3 — Documentation and developer experience

| # | Finding | Files | Change | Verification | Status |
|---|---------|-------|--------|--------------|--------|
| 7 | `git_pr` remediation is simulation-only but offered without warning | `.env.example`, `README.md` | Label the option as simulated in both files. | Doc review | **Done** |
| 9 | CI does not run frontend lint, tests, or build | `.github/workflows/ci.yml`, `Makefile` | Make targets added; CI job pending (see "Pending" below). | Commands run locally: lint, test, build all pass | **Partial** |
| — | `frontend/README.md` is the Vite template | `frontend/README.md` | Replace with project-specific instructions. | Doc review | **Done** |
| 12 | `diagnostics/run` is unauthenticated | `backend/src/cha_bagan/api/routes.py` | Document the exposure in the runbook. | Doc review | **Partial** (auth deferred) |

### Deferred — larger changes

| # | Finding | Why deferred |
|---|---------|--------------|
| 1 | Server-side authentication | Needs a decision on token/SSO design (open decision A). |
| 5 | Duplicate root routes in `main.py` | Frontend and tests exercise the root paths; removing them is a contract change. Needs a migration of `backend/tests/test_api_endpoints.py`. |
| 6 | `config/` and `fixtures/` duplicated at root and under `backend/` | Changing the source of truth affects Docker/Vercel paths and needs a decision (open decision B). |
| 8 | Frontend shows sample data on network errors | UX decision: offline banner and disabled actions (open decision D). |
| 10 | Alert groups transaction safety | Needs a table migration. |
| 7b | Real Git PR remediation | Requires GitHub credentials and an approval design. |
| 13 | `service.py` is 1,750 lines | Refactor; do after behaviour is covered by the tests above. |

## Open decisions

- **A. Authentication.** Options: (1) static API tokens per role, configured by env var; (2) a reverse-proxy or SSO identity header; (3) keep the actor string but document it as untrusted. Recommended: (1), with the frontend sending `Authorization: Bearer`.
- **B. Config/fixtures source of truth.** Recommended: keep `backend/config` and `backend/fixtures` as the only copies and point the root paths at them.
- **C. Alert groups storage.** Recommended: a dedicated `alert_groups` table.
- **D. Offline UI.** Recommended: an explicit offline banner, with mutating controls disabled.

## Verification

- `cd backend && pytest -q && ruff check .`
- `cd frontend && npm run lint && npm test && npm run build`

## Pending: frontend CI job (needs a maintainer)

The GitHub App used for this branch cannot modify `.github/workflows/ci.yml`
(it lacks the `workflows` permission), so this job is not on the branch yet.
Append it under `jobs:` in `.github/workflows/ci.yml`, or grant the permission and
let it be pushed:

```yaml
  frontend:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: frontend
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: npm
          cache-dependency-path: frontend/package-lock.json
      - run: npm ci
      - run: npm run lint
      - run: npm test
      - run: npm run build
```

Item 9 is therefore **Partial**: the `make frontend-lint` / `make frontend-test` targets exist, but CI does not run them yet.
