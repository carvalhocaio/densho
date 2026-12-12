"""Deterministic Markdown hygiene and canonical source checks for densho."""

import pathlib
import re
import sys

import yaml

DOCS_DIR = pathlib.Path("docs")
NESTED_LIST_RE = re.compile(r"^( {1,3})([-*]|\d+\.) ")
FORBIDDEN_SOURCE_RE = re.compile(r"dev\.to|dev community", re.IGNORECASE)
BACKTICK_URL_RE = re.compile(r"`https?://[^`]+`")


def main() -> int:
    errors: list[str] = []
    for path in sorted(DOCS_DIR.rglob("*.md")):
        text = path.read_text(encoding="utf-8")
        if text.startswith("---\n"):
            parts = text.split("---\n", 2)
            if len(parts) < 3:
                errors.append(f"{path}: unclosed YAML frontmatter")
                continue
            try:
                parsed = yaml.safe_load(parts[1])
            except yaml.YAMLError as exc:
                errors.append(f"{path}: invalid YAML frontmatter: {exc}")
                continue
            if not isinstance(parsed, dict):
                errors.append(f"{path}: YAML frontmatter must be a mapping")
                continue
            body = parts[2]
        else:
            body = text

        in_fence = False
        for line_no, line in enumerate(body.splitlines(), start=1):
            if line.strip().startswith("```"):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            if NESTED_LIST_RE.match(line):
                errors.append(
                    f"{path}:{line_no}: nested list indentation must be 4 spaces: {line}"
                )

        if FORBIDDEN_SOURCE_RE.search(text):
            errors.append(f"{path}: forbidden dev.to reference")

        for match in BACKTICK_URL_RE.findall(body):
            errors.append(f"{path}: non-clickable backtick URL {match}")

    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1

    print("All docs checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
