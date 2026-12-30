---
tags:
  - software-engineering
---

# Engenharia de Software

Registros de estudo sobre Python, Go, estratégias de testes, modelos de concorrência e código limpo.

## Áreas de Foco

- **Python & Go:** Padrões idiomáticos, sistemas de tipos, profiling de memória/desempenho e concorrência.
- **Estratégias de Teste:** Testes baseados em propriedades (*property-based*), testes de mutação, testes de contrato e *test doubles*.
- **Código Limpo & Design:** Modelagem de domínio, inversão de dependência, tratamento de erros e refatoração.

## Pergaminhos em Destaque

- **[Qualidade de Oráculos de Teste, AST e Mutation Testing](test-oracle-quality-and-mutation-testing.md)** (`mastered`) — Ilusão da cobertura, Problema do Oráculo, extração determinística via AST, *Property-Based Testing*, análise de mutação e o pipeline fechado de blindagem.
- **[Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound](modern-python-concurrency.md)** (`mastered`) — Anatomia do *event loop* em `asyncio`, concorrência estruturada com `TaskGroup`, limites da Lei de Amdahl, impacto do GIL, subinterpreters (PEP 734) e execução *free-threaded* (PEP 703).

## Leituras Relacionadas

- **[Modernização de Legados com IA](../ai-agents/legacy-modernization-with-ai.md)** — Escala de segurança `L0`–`L4` e integração do pipeline de blindagem de testes com *Agent Skills* híbridas.
- **[Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](../ai-agents/llm-eval-harnesses-and-meta-evaluation.md)** — Conexão entre oráculos de teste fracos e regressões em avaliações de LLMs.
- **[Memória Arquitetural Local-First, Indexação Lexical e MCP](../architecture/local-first-architectural-memory-mcp.md)** — Arquitetura em camadas e SQLite FTS5/BM25 em Python.
