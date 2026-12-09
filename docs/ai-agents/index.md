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
- **[Arquitetura de Agentic Harnesses e Orquestração Determinística](agentic-harnesses-and-deterministic-orchestration.md)** (`mastered`) — Dualidade entre plano cognitivo e controle determinístico no Google ADK, *event loop*, primitivas de orquestração e arquitetura de *callbacks*.
- **[Engenharia de Contexto, Gerenciamento de Estado e Artifacts](context-engineering-state-and-artifacts-adk.md)** (`mastered`) — Economia da atenção, taxonomia de memória no Google ADK, escopos de estado (`temp:`, `user:`, `app:`), externalização via `ArtifactService`, `ContextCacheConfig`, compactação e integração MCP.
