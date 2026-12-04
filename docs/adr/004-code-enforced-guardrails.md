# ADR-004: Code-Enforced Guardrails Outside the Model

- **Status:** Accepted
- **Decision:** Enforce all input, tool, output, policy, and budget guardrails in deterministic Python (`core/guardrails/validator.py` and `adapters/reasoning/guardrails.py`), never relying on LLM prompts. Untrusted log/commit text is scanned and redacted for prompt injections; model outputs must pass Pydantic JSON schema validation and evidence-ID cross-checking; unknown IDs or out-of-policy actions are rejected and routed to `NEEDS_REVIEW`.
- **Consequences:** Malformed JSON, hallucinated evidence IDs (`Scenario R`), and prompt injections (`Scenario Q`) are deterministically blocked and audited.
