# Developer entry points. Backend lives in backend/ (venv at backend/.venv).
PY ?= python3
BACKEND := backend
VENV := $(BACKEND)/.venv
BIN := $(VENV)/bin

.PHONY: setup test lint arch-test

setup:
	$(PY) -m venv $(VENV)
	$(BIN)/pip install -e "$(BACKEND)[dev]"

test:
	cd $(BACKEND) && .venv/bin/pytest -q

lint:
	cd $(BACKEND) && .venv/bin/ruff check .

arch-test:
	cd $(BACKEND) && .venv/bin/pytest -q tests/architecture
