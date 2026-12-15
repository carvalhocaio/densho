---
tags:
  - ai-agents
---

# IA & Agentes

Registros de estudo sobre Large Language Models, fluxos agênticos, orquestração com estado usando LangGraph, pipelines de avaliação e engenharia de contexto.

## Áreas de Foco

- **Fluxos Agênticos:** Uso de ferramentas (*tool use*), loops de planejamento, arquiteturas de memória e coordenação multiagente.
- **LangGraph:** Máquinas de estado, *checkpointing*, padrões *human-in-the-loop* e streaming.
- **Avaliações (Evals):** LLM-as-a-judge, asserções determinísticas, datasets de regressão e observabilidade.
- **Engenharia de Contexto:** Estratégias de recuperação (*retrieval*), compressão de prompts e saídas estruturadas.

## Pergaminhos em Destaque

- **[Modernização de Legados com IA](legacy-modernization-with-ai.md)** (`mastered`) — Abordagem *evidence-first*, escada de tratamento, níveis de segurança `L0`–`L4` e arquitetura de *Agent Skills* cognitivas e híbridas.
- **[Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](zero-trust-agent-triage-and-boundaries.md)** (`mastered`) — Separação entre plano de controle e plano de dados em LLMs, defesa contra *prompt injection*, perímetro determinístico e máquinas de estado para triagem segura.
- **[Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](agentic-loop-and-tool-ergonomics.md)** (`mastered`) — Sistema de transição em tempo discreto, invariantes determinísticos de parada e design de interfaces agente-computador para eliminar alucinações em *tools*.
- **[Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](llm-eval-harnesses-and-meta-evaluation.md)** (`mastered`) — Métricas `pass@k` e `pass^k`, hierarquia de *graders*, isolamento de raciocínio sem *tools* e calibração de juízes LLM com Kappa de Cohen.
- **[Estado de Agentes como Projeção de Eventos no Google ADK](agent-state-as-event-projection-adk.md)** (`refined`) — O log de eventos como fonte da verdade e o `State` como projeção, escopos `user:`/`temp:` como ciclos de vida, mutação *in-place*, *lost update* entre sessões, fronteiras de serialização e vazamento de estado em *evals* repetidos.

## Leituras Relacionadas

- **[Memória Arquitetural Local-First, Indexação Lexical e MCP](../architecture/local-first-architectural-memory-mcp.md)** — Como persistir contexto entre sessões de agentes CLI com SQLite FTS5 e MCP.
- **[Engenharia de Contexto como Memória Virtual](../architecture/context-engineering-and-virtual-memory.md)** — Hierarquia de `Session`, `State`, `Artifacts`, compactação e *prefix caching*.
- **[Qualidade de Oráculos de Teste, AST e Mutation Testing](../software-engineering/test-oracle-quality-and-mutation-testing.md)** — Blindagem determinística de código de domínio e análise de mutação em pipelines agênticos.
