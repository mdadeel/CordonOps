# Developer entry points. Backend lives in backend/ (venv at backend/.venv).
# On Windows without GNU Make, run the equivalent PowerShell commands shown in README.md.
BACKEND := backend
VENV := $(BACKEND)/.venv

ifeq ($(OS),Windows_NT)
	PY ?= python
	BIN := $(VENV)/Scripts
else
	PY ?= python3
	BIN := $(VENV)/bin
endif

.PHONY: setup test lint arch-test api worker frontend-dev frontend-build frontend-lint frontend-test

setup:
	$(PY) -m venv $(VENV)
	$(BIN)/pip install -e "$(BACKEND)[dev]"

test:
	cd $(BACKEND) && $(patsubst $(BACKEND)/%,%,$(BIN))/pytest -q

lint:
	cd $(BACKEND) && $(patsubst $(BACKEND)/%,%,$(BIN))/ruff check .

arch-test:
	cd $(BACKEND) && $(patsubst $(BACKEND)/%,%,$(BIN))/pytest -q tests/architecture

api:
	cd $(BACKEND) && $(patsubst $(BACKEND)/%,%,$(BIN))/uvicorn cha_bagan.main:app --host 0.0.0.0 --port 8001 --reload

worker:
	cd $(BACKEND) && $(patsubst $(BACKEND)/%,%,$(BIN))/python -m cha_bagan.worker.loop

frontend-dev:
	cd frontend && npm run dev

frontend-build:
	cd frontend && npm run build

frontend-lint:
	cd frontend && npm run lint

frontend-test:
	cd frontend && npm test
