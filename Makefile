.PHONY: help serve build check

help: ## Lista os comandos disponíveis
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-12s\033[0m %s\n", $$1, $$2}'

serve: ## Sobe o servidor local com live-reload
	uv run mkdocs serve

build: ## Executa build estrito do site
	uv run mkdocs build --strict

check: build ## Executa build estrito e auditoria de marcação e política canônica
	uv run python scripts/check_docs.py
