---
tags:
  - architecture
---

# Arquitetura

Registros de estudo sobre system design, sistemas distribuídos, garantias de mensageria e registros de decisões arquiteturais (ADRs).

## Áreas de Foco

- **Sistemas Distribuídos:** Consenso, replicação, particionamento, idempotência e modos de falha.
- **Mensageria & Streaming:** Arquiteturas orientadas a eventos, padrão *outbox*, *backpressure* e semânticas de entrega.
- **System Design:** Trade-offs de escalabilidade, topologias de cache, *rate limiting* e motores de armazenamento.
- **Decisões Arquiteturais:** Contexto, restrições, alternativas consideradas e consequências.

## Pergaminhos em Destaque

- **[Memória Arquitetural Local-First, Indexação Lexical e MCP](local-first-architectural-memory-mcp.md)** (`mastered`) — Contexto persistente para agentes de CLI, recuperação lexical BM25 com SQLite FTS5 versus busca vetorial, sincronização incremental e design de interfaces MCP.
- **[Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching](context-engineering-and-virtual-memory.md)** (`mastered`) — Hierarquia de contexto inspirada no Google ADK (`Session`, `State`, `Memory`, `Artifacts`), *lazy-loading*, compactação em janela deslizante e *prefix caching*.
- **[Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox](distributed-queues-idempotency-and-outbox.md)** (`mastered`) — Semânticas de entrega, impossibilidade de *exactly-once* puro (Problema dos Dois Generais), eliminação de *dual-write* via *Transactional Outbox*, consumidores idempotentes, *Full Jitter* e contenção com *Dead-Letter Queues*.
- **[Observabilidade e Tracing Semântico em Sistemas Agênticos](semantic-tracing-and-agent-observability.md)** (`mastered`) — Por que logs clássicos falham em fluxos não-determinísticos, anatomia de *traces* hierárquicos com OpenTelemetry, atribuição granular de custo e latência de caminho crítico, controle de cardinalidade e amostragem *tail-based*.

## Leituras Relacionadas

- **[Modernização de Legados com IA](../ai-agents/legacy-modernization-with-ai.md)** — As Partes I e II abordam arquitetura de sistemas legados, costuras de Feathers (*seams*), testes de caracterização e padrões *Strangler Fig* e Camada Anticorrupção.
