---
title: Arquitetura de Agentic Harnesses e Orquestração Determinística
description: Separação entre raciocínio probabilístico e controle determinístico no Google ADK, event loop, primitivas de orquestração, callbacks e invariantes de harness.
status: mastered
tags:
  - ai-agents
  - agentic-harness
  - google-adk
  - orchestration
  - architecture
  - callbacks
---

# Capítulo 1: Arquitetura de *Agentic Harnesses* e Orquestração Determinística

**Projeto Densho — Trilha de Engenharia Agêntica e Orquestração (v2.6+)**

---

## 1.1 O Paradigma de 2026: A Ascensão do *Agentic Harness*

A engenharia de sistemas baseados em Grandes Modelos de Linguagem (LLMs) atravessou três eras distintas em um curto intervalo de evolução arquitetural:

1. **Era da Engenharia de Prompt (2023–2024):** O foco residia na formulação semântica da instrução (*"O que devo perguntar ao modelo?"*), operando predominantemente em chamadas *stateless* de turno único.
2. **Era da Engenharia de Contexto (2025):** A atenção deslocou-se para a curadoria dinâmica de memória e recuperação (*"Quais informações o modelo deve enxergar nesta janela?"*).
3. **Era da Engenharia de *Harness* (2026):** Conforme consolidado pelas publicações técnicas do GitHub Blog ao longo de 2026 (*Evaluating performance and efficiency of the GitHub Copilot agentic harness*, *Beyond code generation: A developer's guide to agentic engineering*), o modelo fundacional tornou-se um componente intercambiável (*commodity* cognitiva), enquanto o diferencial competitivo e a confiabilidade em produção residem no **Agentic Harness** — o invólucro de infraestrutura determinística que governa como o modelo raciocina, invoca ferramentas, gerencia estado e recupera-se de falhas.

> **Definição Formal — Agentic Harness:**  
> É a camada de *runtime*, controle de fluxo, gerenciamento de estado, observabilidade e aplicação de políticas (*guardrails*) que envolve um ou mais modelos probabilísticos. Enquanto o modelo fornece a inteligência bruta, o *harness* molda, restringe e estabiliza a aplicação dessa inteligência para garantir eficiência de tokens, previsibilidade operacional e baixa variância entre execuções.

No ecossistema do **Google Agent Development Kit (`adk.dev`)**, essa filosofia materializa-se na separação estrita entre **Agentes Cognitivos** (movidos a inferência probabilística) e **Primitivas de Orquestração e Interceptação** (movidas a código determinístico e orientadas a eventos).

---

## 1.2 A Dualidade Fundamental: Controle Determinístico vs. Raciocínio Probabilístico

O erro arquitetural mais frequente na construção de sistemas multiagentes é delegar ao LLM a responsabilidade de gerenciar o próprio fluxo de controle de alto nível (por exemplo, pedir em linguagem natural que um modelo *"sempre valide o esquema JSON antes de chamar a API e tente no máximo três vezes"*). Modelos autorregressivos operam sobre distribuições de probabilidade condicionadas ao contexto; portanto, a adesão a restrições estruturais por meio exclusivo de *prompting* apresenta variância não nula.

A arquitetura do Google ADK resolve esse problema particionando o sistema em dois planos ortogonais:

| Dimensão Arquitetural | Plano Cognitivo (Probabilístico) | Plano de Orquestração e Controle (Determinístico) |
| :--- | :--- | :--- |
| **Primitiva no ADK** | `LlmAgent` | `SequentialAgent`, `ParallelAgent`, `LoopAgent`, `Workflow` (Grafo), `Callbacks` e `Plugins` |
| **Mecanismo de Decisão** | Distribuição de probabilidade sobre tokens ($P(w_t \mid w_{<t}, C)$) | Máquinas de estado, grafos direcionados, funções assíncronas e predicados booleanos |
| **Responsabilidade** | Síntese semântica, interpretação de intenção ambígua, planejamento heurístico, geração de chamadas de função (`FunctionCall`) | Topologia de execução, concorrência, isolamento de estado, limites de iteração, validação de contratos e interceptação de ciclo de vida |
| **Falibilidade** | Alucinação, desvio de formato, loops infinitos de raciocínio | Erros de infraestrutura, violações de contrato de esquema ou timeouts explícitos |

No projeto **Densho**, essa separação garante que o raciocínio probabilístico seja confinado a fronteiras bem delimitadas (*bounded contexts*), enquanto a espinha dorsal da aplicação permanece auditável, testável e determinística.

---

## 1.3 O Núcleo Cognitivo e o *Event Loop* do Google ADK

Para compreender como o ADK atua como um *harness*, é necessário analisar seu modelo de execução baseado em geradores assíncronos e fluxos de eventos (`Event Loop`).

No ADK, o `Runner` coordena a execução de um agente raiz (`root_agent`) em conjunto com o `SessionService`. Todo agente herda de `BaseAgent` e implementa o método assíncrono `_run_async_impl(ctx: InvocationContext)`, que não retorna um valor final único, mas sim um **fluxo contínuo de objetos `Event`** (`yield Event(...)`).

```
[Usuário] ──(Query)──> [Runner] ──(InvocationContext)──> [Agente Raiz]
                          ▲                                    │
                          │ (1. Yield Event: FunctionCall)     │
                          ├────────────────────────────────────┘
                          │ (2. Runner persiste no SessionService & pausa agente)
                          │ (3. Retoma execução do agente)
                          ▼
                       [Agente] ──(Executa Tool / Atualiza state_delta)──> [Yield Final Event]
```

Cada vez que um `LlmAgent` emite um evento (seja uma intenção de chamar uma ferramenta via `FunctionCall`, o resultado de uma ferramenta via `FunctionResponse` ou uma resposta textual), sua execução é **pausada** até que o `Runner` confirme a persistência do evento e a aplicação de eventuais mutações de estado (`EventActions.state_delta` e `artifact_delta`) no `SessionService`. Esse mecanismo de *yield-pause-commit-resume* assegura consistência transacional entre cada passo cognitivo.

---

## 1.4 Primitivas de Orquestração Determinística

O Google ADK oferece primitivas estruturais para compor agentes sem consultar um LLM para decisões de roteamento fixo.

> **Nota de Evolução Arquitetural (ADK 2.6+):**  
> Na arquitetura do ADK v2.6+, os agentes de fluxo baseados em templates (`SequentialAgent`, `ParallelAgent` e `LoopAgent`) passaram a ser formalmente marcados como *deprecated* em favor do motor unificado de **Grafos de Workflow (`Workflow` / `Graph-based workflows`)** e **Workflows Dinâmicos**. Contudo, os padrões semânticos que eles representam permanecem como os três pilares fundamentais da orquestração determinística — seja via classes legadas ou via topologias equivalentes no motor de grafos.

### 1.4.1 `SequentialAgent` (Pipeline Linear Determinístico)
O `SequentialAgent` opera como uma linha de montagem estrita. Dado um vetor ordenado de subagentes $[A_1, A_2, \dots, A_n]$, o orquestrador invoca `run_async()` de $A_i$ e aguarda a exaustão completa de seu fluxo de eventos antes de iniciar $A_{i+1}$.

* **Mecanismo de Acoplamento de Dados:** Todos os subagentes compartilham o mesmo `InvocationContext` e a mesma `Session`. A passagem de dados ocorre de forma determinística por meio do estado compartilhado (`session.state`). Um agente $A_i$ configurado com `output_key="artefato_intermediario"` escreve seu resultado no estado da sessão, permitindo que $A_{i+1}$ o consuma via injeção de template (`{artefato_intermediario}`) em sua instrução, sem depender de repasse conversacional ruidoso.
* **Equivalência em Grafos (ADK 2.x):** Representado por arestas lineares explícitas (`Start -> NodeA -> NodeB`), onde a saída tipada de um nó (`event.Output`) alimenta diretamente a entrada do sucessor.

### 1.4.2 `ParallelAgent` (Execução Concorrente *Fan-Out / Gather*)
Quando subtarefas são ortogonais e independentes, a execução sequencial introduz latência desnecessária e poluição cruzada de contexto. O `ParallelAgent` dispara o método `run_async()` de todos os seus subagentes simultaneamente em ramos de execução concorrentes.

* **Isolamento de Histórico vs. Estado Compartilhado:** Durante a execução paralela, cada subagente opera em seu próprio ramo de eventos — não há compartilhamento automático do histórico conversacional entre irmãos durante a execução, evitando interferência cognitiva. Entretanto, todos os ramos gravam na mesma `Session`.
* **Prevenção de Condições de Corrida (*Race Conditions*):** Como o entrelaçamento (*interleaving*) dos eventos emitidos pelos ramos concorrentes é não determinístico, cada subagente paralelo **deve** gravar sua saída em uma chave exclusiva (`output_key="analise_seguranca"`, `output_key="analise_performance"`). Um agente sintetizador subsequente (orquestrado via `SequentialAgent` ou nó de junção *Fan-In* no grafo) consolida essas chaves após a barreira de sincronização.

### 1.4.3 `LoopAgent` (Iteração Controlada e Refinamento com Condição de Parada)
O `LoopAgent` implementa um laço `while` determinístico sobre uma sequência de subagentes (por exemplo, o padrão *Generator-Critic*, composto por `[GeradorAgent, CriticoAgent]`).

* **Controle de Terminação:** O `LoopAgent` não utiliza heurística implícita para encerrar o ciclo. A parada é governada estritamente por dois mecanismos determinísticos:
  1. **Limite Rígido (`max_iterations`):** Um teto numérico que garante que o sistema nunca entre em divergência infinita de custo e latência.
  2. **Sinalização Explícita de Escalonamento (`escalate=True`):** Um subagente avaliador (ou ferramenta/callback determinístico) sinaliza a satisfação dos critérios de aceite emitindo um evento com `EventActions(escalate=True)` (ou invocando a ferramenta nativa `exit_loop`). Ao interceptar `escalate=True`, o `LoopAgent` interrompe imediatamente o ciclo atual e devolve o controle ao nível superior.

---

## 1.5 Interceptação Determinística: A Arquitetura de *Callbacks*

Mesmo dentro de um único `LlmAgent`, o *harness* não deve tratar a execução do modelo como uma caixa-preta monolítica. O ADK expõe **pontos de interceptação síncronos/assíncronos (`Callbacks`)** que permitem ao engenheiro inspecionar, modificar, auditar ou curto-circuitar o fluxo antes e depois de cada fronteira crítica.

```
[Entrada] ──> (before_agent_callback) ──> [LlmAgent]
                                              │
                     ┌────────────────────────┴────────────────────────┐
                     ▼                                                 ▼
         (before_model_callback)                           (before_tool_callback)
                     │                                                 │
             [Chamada ao LLM]                                 [Execução da Tool]
                     │                                                 │
         (after_model_callback)                            (after_tool_callback)
                     └────────────────────────┬────────────────────────┘
                                              ▼
[Saída]   <── (after_agent_callback)  <───────┘
```

### Taxonomia e Semântica de Curto-Circuito (*Short-Circuiting*)

1. **Callbacks de Ciclo de Vida do Agente (`before_agent_callback`, `after_agent_callback`):**  
   Disponíveis em qualquer `BaseAgent`. Se `before_agent_callback` retornar um objeto `Content` em vez de `None`, o ADK **ignora completamente** a execução principal do agente (poupando a chamada ao LLM) e utiliza o conteúdo retornado como resposta final. Isso permite implementar *caches* semânticos determinísticos, validações de permissão e bloqueios de entrada.
2. **Callbacks de Interação com o Modelo (`before_model_callback`, `after_model_callback`):**  
   Exclusivos do `LlmAgent`. Permitem inspecionar e mutar o `LlmRequest` antes do envio à API (ex.: injeção dinâmica de instruções de sistema preservando a estabilidade do prefixo de cache) e validar ou sanitizar o `LlmResponse` imediatamente após a inferência (ex.: detecção de PII ou verificação de conformidade estrutural).
3. **Callbacks de Execução de Ferramentas (`before_tool_callback`, `after_tool_callback`):**  
   Atuam como barreiras de segurança (*guardrails*) e governança sobre o espaço de ações. O `before_tool_callback` pode validar argumentos gerados probabilisticamente pelo modelo contra políticas de negócio antes que qualquer efeito colateral externo ocorra, podendo abortar a execução ou exigir aprovação humana (*Human-in-the-Loop*).

---

## 1.6 Síntese Arquitetural: Conectando ADK e os Princípios do GitHub Blog (2026)

Ao cruzar a documentação oficial do Google ADK com as análises empíricas publicadas pelo GitHub Engineering em 2026 sobre *Agentic Harnesses* e *Agentic Engineering*, emergem quatro invariantes de projeto que devem guiar a implementação do **Densho**:

1. **O *Harness* Governa a Variância do Modelo:**  
   Nos benchmarks publicados pelo GitHub em 2026 (*Terminal-Bench* e *SWE-bench*), a mesma família de modelos apresentou variações drásticas na taxa de resolução e no consumo de tokens dependendo do *harness* utilizado. No ADK, reduz-se essa variância substituindo instruções longas e monolíticas por grafos determinísticos de responsabilidades pequenas (`SequentialAgent` / `Workflow`), onde cada nó possui um contexto mínimo e focado.
2. **Estabilidade de Prefixo e Economia de Tokens (*Cache-First Design*):**  
   Artigos de arquitetura de *harness* em 2026 destacam que o *Prompt Caching* dita a estrutura do sistema: prefixos de instrução estáticos e histórico *append-only* maximizam o reaproveitamento de cache. No ADK, o uso de `session.state` combinado com `before_model_callback` e armazenamento externo de artefatos (`ArtifactService`) evita a reescrita constante do *system prompt* e impede que saídas extensas de ferramentas saturem a janela de contexto.
3. **Observabilidade Orientada a Traços (*Trace-Driven Evaluation*):**  
   A engenharia agêntica moderna trata o **rastro de execução passo a passo** (*step-level trace*), e não apenas a resposta final, como a unidade primária de depuração e evolução. O modelo orientado a eventos do ADK (`Event` streams com `author`, `actions`, `state_delta` e timestamps) fornece nativamente a telemetria granular exigida para auditar falhas de raciocínio versus falhas de orquestração.
4. **Ciclo *Plan → Build → Verify → Observe*:**  
   Conforme descrito em *Beyond code generation: A developer's guide to agentic engineering* (GitHub Blog, Nov/2026), sistemas agênticos maduros separam a geração da verificação. No ADK, esse princípio traduz-se diretamente na composição de pipelines onde agentes geradores probabilísticos são obrigatoriamente sucedidos por nós determinísticos de validação (`FunctionNode` / `after_tool_callback`) ou laços de crítica limitados (`LoopAgent` com `max_iterations`).

---

## 1.7 Referências Bibliográficas e Documentação Técnica

1. **Google Agent Development Kit (ADK) — Documentação Oficial:**
   * *Workflows: Multi-Agent, Multi-Node Applications.* Disponível em: `https://adk.dev/workflows/`
   * *Template Agent Workflows (`SequentialAgent`, `ParallelAgent`, `LoopAgent`).* Disponível em: `https://adk.dev/agents/workflow-agents/`
   * *Graph-Based Agent Workflows & Routes (ADK 2.x).* Disponível em: `https://adk.dev/graphs/` e `https://adk.dev/graphs/routes/`
   * *Callbacks: Observe, Customize, and Control Agent Behavior.* Disponível em: `https://adk.dev/callbacks/` e `https://adk.dev/callbacks/types-of-callbacks/`
   * *Runtime & Event Loop Architecture.* Disponível em: `https://adk.dev/runtime/event-loop/`
2. **Google Cloud & Google Developers Blog:**
   * *Developer's Guide to Multi-Agent Patterns in ADK.* Google Developers Blog, Dezembro de 2025. Disponível em: `https://developers.googleblog.com/developers-guide-to-multi-agent-patterns-in-adk/`
   * Irani, R. *Google ADK 2: Collaborative Multi-Agent Patterns — A Practical Guide.* Google Cloud Community, Agosto de 2026.
3. **GitHub Blog & Engenharia Agêntica (2026):**
   * Basava, S.; Castro, C. *Evaluating performance and efficiency of the GitHub Copilot agentic harness across models and tasks.* The GitHub Blog, Junho de 2026. Disponível em: `https://github.blog/ai-and-ml/github-copilot/evaluating-performance-and-efficiency-of-the-github-copilot-agentic-harness-across-models-and-tasks/`
   * Liffen, N.; Holleran, P. *Beyond code generation: A developer's guide to agentic engineering.* The GitHub Blog, Novembro de 2026. Disponível em: `https://blog.github.com/ai-and-ml/github-copilot/beyond-code-generation-a-developers-guide-to-agentic-engineering/`
   * GitHub Changelog & Universe 2026. *GitHub Agentic Workflows generally available* (Outubro de 2026) e *GitHub Copilot benchmarks site adds harness comparisons* (Novembro de 2026).
