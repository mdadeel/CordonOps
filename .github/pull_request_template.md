## What and why

<!-- What does this change do, and why is it needed? Link the issue if there is one. -->

## How it was tested

- [ ] `cd backend && ruff check . && mypy && pytest -q`
- [ ] `cd frontend && npm run lint && npm run typecheck && npm test && npm run build`
- [ ] Manually exercised in the console (describe below), if UI or API behaviour changed

## Checklist

- [ ] No secrets, tokens or personal paths in the diff
- [ ] `core/` still imports nothing from `adapters/`, FastAPI, httpx or YAML
- [ ] Docs, `.env.example` or ADRs updated if behaviour or configuration changed
- [ ] Safety-chain or guardrail changes have tests
