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

## Adding New Notes

1. Copy `docs/templates/study-note.md` into the target track directory (`docs/ai-agents/`, `docs/architecture/`, `docs/software-engineering/`, or `docs/til/`).
2. Update the YAML frontmatter (`tags` and `status`: `draft` | `refined` | `mastered`).
3. Add the page to `nav` in `mkdocs.yml` if you want it pinned in the sidebar navigation.
4. Run `uv run mkdocs build --strict` to verify links, plugins, and formatting before committing.
