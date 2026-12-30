# Contributing to CordonOps

Thanks for helping. This project is a bounded incident-response agent, so changes
are judged first on whether they keep remediation safe and auditable.

## Setup

```bash
cp .env.example .env          # no keys needed for local work
make setup                    # backend venv at backend/.venv with dev tools
cd frontend && npm ci         # exact locked frontend dependencies
```

Requirements: Python 3.11+, Node.js 22.12+ (see `frontend/.nvmrc`).

## Workflow

1. Branch from `main` (`feat/...`, `fix/...`, `chore/...`, `docs/...`).
   Do not push directly to `main`.
2. Keep commits small and focused, with messages in the
   [Conventional Commits](https://www.conventionalcommits.org/) style already used in
   this repository (`fix(backend): ...`, `docs: ...`).
3. Run the checks before opening a pull request:

   ```bash
   make lint typecheck test      # backend: ruff, mypy, pytest
   make frontend-check           # frontend: oxlint, tsc, vitest, build
   ```

4. Open a pull request and fill in the template. CI must be green before merge.

## Architecture rules

- `backend/src/cha_bagan/core/` is pure domain logic. It must not import
  `adapters/`, FastAPI, httpx, YAML or any LLM SDK.
  `tests/architecture/test_import_boundary.py` enforces this.
- New external integrations go behind a port in `core/ports.py` with an adapter
  in `adapters/`.
- Every change to the safety chain, guardrails, approval or kill-switch logic needs
  tests, including the failure path.
- Record significant design decisions as an ADR in `docs/adr/`.

## Security

- Never commit `.env`, API keys, tokens or database files (they are git-ignored).
- Do not put secrets in URLs or log or return raw exception text from provider
  calls; use `service.safe_error_summary()` for errors that reach API responses.
- Report vulnerabilities privately to the maintainers rather than in a public issue.
