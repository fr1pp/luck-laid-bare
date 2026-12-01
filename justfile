set dotenv-load
set shell := ["bash", "-euo", "pipefail", "-c"]

[private]
default:
    @just --list

# Build every preset's mod zip and preview
build:
    uv run -q build.py

# Render the mod page images: file previews into media/, gallery into dist/gallery/
media:
    uv run -q media.py

# Regenerate assets/ from the installed game ($KCD2)
extract:
    uv run -q extract.py

# Lint
check:
    uvx ruff check .
