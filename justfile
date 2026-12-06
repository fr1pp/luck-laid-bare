set dotenv-load
set shell := ["bash", "-euo", "pipefail", "-c"]

[private]
default:
    @just --list

# Build every preset's mod zip and preview
build:
    bun src/build.ts

# Render the mod page images: file previews into media/, gallery into dist/gallery/
media:
    bun src/media.ts

# Regenerate assets/ from the installed game ($KCD2)
extract:
    bun src/extract.ts

# Bundle the renderer for browsers into dist/web/, with what each die is drawn from
web:
    bun src/export.ts

# Type-check, lint, check formatting and run the tests
check:
    bun check
    bun lint
    bun fmt --check
    bun test

# Accept the current renders as the reference the tests compare against
golden:
    UPDATE_GOLDEN=1 bun test
