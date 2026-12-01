set dotenv-load
set shell := ["bash", "-euo", "pipefail", "-c"]

[private]
default:
    @just --list

# Build every preset's mod zip and preview
build:
    uv run -q build.py

# Regenerate assets/ from the installed game ($KCD2)
extract:
    uv run -q extract.py

# Lint
check:
    uvx ruff check .
