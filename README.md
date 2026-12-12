# densho

Personal engineering and AI study logs built with [Material for MkDocs](https://squidfunk.github.io/mkdocs-material/) and managed with [uv](https://docs.astral.sh/uv/).

## Local Development

Install dependencies:

```bash
uv sync
```

Start the live-reloading documentation server:

```bash
uv run mkdocs serve
```

Build the static site with strict validation:

```bash
uv run mkdocs build --strict
```

## Adding New Scrolls

1. Create a new `.md` scroll in the target track directory (`docs/ai-agents/`, `docs/architecture/`, or `docs/software-engineering/`).
2. Set the YAML frontmatter (`title`, `description`, `status`: `draft` | `refined` | `mastered`, and `tags`), quoting values that contain colons.
3. Register the scroll in `nav` in `mkdocs.yml` and in the track's `index.md`.
4. Run `make check` (`uv run mkdocs build --strict` and `scripts/check_docs.py`) to verify links, YAML frontmatter, plugins, and formatting before committing.

## Canonical Source Policy

`densho` is the canonical knowledge base for distilled engineering theory and architectural scrolls. External self-citations in scroll references must point exclusively to primary GitHub repositories, academic/technical literature, or internal `densho` cross-references — never to `dev.to` / `DEV Community`.
