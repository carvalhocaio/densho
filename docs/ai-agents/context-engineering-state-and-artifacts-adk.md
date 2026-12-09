---
title: Engenharia de Contexto, Gerenciamento de Estado e Artifacts
description: Economia da atenção, taxonomia de memória no Google ADK, escopos de estado, externalização com ArtifactService, context caching, compactação e integração MCP.
status: mastered
tags:
  - ai-agents
  - context-engineering
  - google-adk
  - state-management
  - mcp
  - architecture
---

# Capítulo 2: Engenharia de Contexto, Gerenciamento de Estado e *Artifacts*

**Projeto Densho — Trilha de Engenharia Agêntica e Orquestração (v2.6+)**

## 2.1 A Economia da Atenção em Sistemas Agênticos

Se o *Agentic Harness* (Capítulo 1) define o esqueleto determinístico de execução, a **Engenharia de Contexto** governa a qualidade do sinal cognitivo que atravessa esse esqueleto. Em arquiteturas multiagentes de longa duração, o principal modo de falha não é a incapacidade de raciocínio do modelo fundacional, mas a **degradação progressiva da janela de contexto** — fenômeno documentado na literatura de 2026 como *Context Rot* ou *Context Bloat*.

Considere o custo computacional e cognitivo de uma sessão agêntica. A cada passo $t$ de um ciclo de inferência, o modelo processa uma sequência concatenada de tokens:

$$C_t = \left[ I_{\text{static}} \;\Vert\; I_{\text{dynamic}}(S_t) \;\Vert\; H_{1:t-1} \;\Vert\; O_{\text{tools}, t} \right]$$

onde $I_{\text{static}}$ representa as instruções imutáveis de sistema, $I_{\text{dynamic}}(S_t)$ as diretrizes parametrizadas pelo estado atual $S_t$, $H_{1:t-1}$ o histórico de eventos conversacionais e $O_{\text{tools}, t}$ as observações retornadas por ferramentas. Quando o *harness* permite que payloads brutos (como *diffs* extensos, logs de compilação ou documentos JSON) sejam despejados diretamente em $H_{1:t-1}$, dois efeitos colaterais ocorrem simultaneamente:

1. **Diluição de Atenção (*Lost in the Middle*):** A densidade informacional cai, aumentando a probabilidade de o modelo ignorar restrições críticas definidas no início do *prompt*.
2. **Invalidação de Cache e Latência Quadrática:** Mutações não estruturadas no prefixo de $C_t$ quebram o reaproveitamento de *KV-Cache* nos provedores de inferência, multiplicando o custo por token e o *Time-to-First-Token* (TTFT).

O **Google Agent Development Kit (`adk.dev`)** endereça esse problema substituindo a ideia de um "histórico único de chat" por uma arquitetura estratificada de memória, estado tipado e armazenamento externo de artefatos.

## 2.2 Taxonomia de Memória no Google ADK

O ADK particiona os dados de uma aplicação agêntica em três camadas ortogonais, cada qual com ciclo de vida, semântica de persistência e impacto distintos sobre a janela de contexto do LLM:

| Camada Arquitetural | Serviço Responsável | Escopo Temporal | Visibilidade no Prompt do LLM | Caso de Uso Canônico |
| :--- | :--- | :--- | :--- | :--- |
| **Estado Operacional (`session.state`)** | `SessionService` | Invocação, Sessão, Usuário ou Aplicação | Indireta (via injeção de template `{chave}` ou leitura em *callbacks*/ferramentas) | Flags de controle, contadores de loop, metadados estruturados, preferências |
| **Armazenamento Binário (`Artifacts`)** | `ArtifactService` | Sessão ou Usuário (com versionamento automático) | Nula por padrão (carregado sob demanda como `Part` multimodal) | Arquivos fonte, relatórios PDF/Markdown, imagens, logs extensos |
| **Memória Semântica (`Memory`)** | `MemoryService` | Transversal a múltiplas sessões históricas | Sob demanda (via ferramentas de busca semântica como `load_memory`) | Fatos aprendidos em sessões passadas, base de conhecimento episódica |

Essa separação permite que o **Densho** mantenha o histórico conversacional enxuto, delegando dados estruturados ao `session.state` e cargas pesadas ao `ArtifactService`.

## 2.3 Anatomia do `InvocationContext` e Hierarquia de Escopos de Estado

Durante a execução de um turno (*invocation*), o `Runner` instancia um `InvocationContext` que transporta referências ao `SessionService`, `ArtifactService`, `MemoryService` e ao estado mutável da sessão. Para preservar o princípio do menor privilégio, o ADK expõe visões especializadas desse contexto conforme a fronteira de execução:

* **`ReadonlyContext`:** Entregue a provedores de instrução (`InstructionProvider`), permitindo leitura segura do estado sem efeitos colaterais durante a montagem do *prompt*.
* **`CallbackContext`:** Entregue aos *callbacks* de ciclo de vida de agente e modelo, habilitando mutação controlada de estado e manipulação de artefatos.
* **`ToolContext`:** Especialização de `CallbackContext` entregue às ferramentas, adicionando `function_call_id` (para rastreabilidade transacional entre chamada e resposta) e primitivas de autenticação e escalonamento (`actions.escalate`).

### Semântica Transacional e Prefixos de Escopo

Mutações realizadas em `context.state['chave'] = valor` não são gravadas imediatamente no banco de dados no instante da atribuição. Em alinhamento com o *Event Loop* do ADK (Seção 1.3), o framework registra a alteração como um delta (`EventActions.state_delta`) anexado ao próximo `Event` emitido. Apenas quando o `Runner` processa esse evento via `SessionService.append_event()` é que o estado é efetivamente consolidado, garantindo atomicidade entre o rastro de eventos e o estado persistido.

O ADK define quatro escopos lógicos governados por prefixos de nomenclatura na chave:

1. **Escopo Temporário (`temp:`):** Ex.: `temp:sql_query_gerada`. Existe estritamente durante a invocação corrente (um único turno usuário $\rightarrow$ agente). O `Runner` descarta automaticamente todas as chaves `temp:` ao final da invocação, evitando poluição de estado entre turnos subsequentes. Ideal para passagem de dados intermediários dentro de um `SequentialAgent`.
2. **Escopo de Sessão (sem prefixo):** Ex.: `etapa_atual`. Persiste ao longo de toda a conversa ativa (`session_id`), sendo isolado de outras sessões do mesmo usuário.
3. **Escopo de Usuário (`user:`):** Ex.: `user:preferencia_linguagem`. Transcende sessões individuais, compartilhando estado entre todas as sessões de um mesmo `user_id` (requer um `SessionService` persistente, como `DatabaseSessionService` ou `VertexAiSessionService`).
4. **Escopo de Aplicação (`app:`):** Ex.: `app:schema_versao`. Estado global compartilhado entre todos os usuários e sessões da mesma aplicação (`app_name`).

## 2.4 Externalização de Dados Pesados com `ArtifactService`

Um antipadrão crítico em sistemas agênticos ocorre quando uma ferramenta retorna um arquivo de 50 KB como string dentro do `FunctionResponse`. Esse payload permanece permanentemente ancorado no histórico de eventos da sessão, sendo reenviado a cada nova chamada ao LLM até o fim da conversa.

O **`ArtifactService`** (`BaseArtifactService`, com implementações `InMemoryArtifactService`, `FileArtifactService` e `GcsArtifactService`) resolve esse gargalo fornecendo um sistema de arquivos virtual, endereçável por nome (`filename`) e **automaticamente versionado**.

```
[Tool / Callback] ──(save_artifact: "relatorio.md", Part)──> [ArtifactService]
        │                                                           │
        │ (1. Registra artifact_delta: v1)                          │ (2. Persiste bytes + MIME)
        ▼                                                           ▼
[Event Stream] ──(Apenas metadado leve no histórico)      [Storage: GCS / Local / Mem]
```

Ao salvar um artefato usando a estrutura padrão `google.genai.types.Part` (contendo `inline_data` com `data` binário e `mime_type`), o fluxo conversacional registra apenas a referência leve da operação (`EventActions.artifact_delta`), mantendo o conteúdo bruto fora da janela de contexto ativa. Quando um agente subsequente precisa inspecionar o arquivo, ele invoca `load_artifact` pontualmente ou injeta o `Part` apenas naquele turno específico. Além disso, como cada gravação sob o mesmo `filename` incrementa monotonicamente o número de versão (`v0`, `v1`, `v2`...), o *harness* ganha capacidade nativa de auditoria e *rollback* de artefatos produzidos por laços de refinamento (`LoopAgent`).

## 2.5 Estabilidade de Prefixo e *Model Context Caching*

Conforme demonstrado nas análises de eficiência de *harnesses* publicadas pelo GitHub Engineering em 2026 (*Evaluating performance and efficiency of the GitHub Copilot agentic harness*), a viabilidade econômica de agentes autônomos depende diretamente da taxa de acerto de *Prompt Caching* (*Cache Hit Ratio*). Provedores de modelos modernos aplicam descontos significativos de latência e custo quando o prefixo exato de tokens de uma requisição coincide com uma entrada em cache recente.

Entretanto, se um desenvolvedor interpola variáveis dinâmicas (como *timestamps*, contadores ou estado volátil) diretamente na instrução principal do agente, o hash do prefixo muda a cada turno, invalidando o cache sistematicamente.

O Google ADK introduz duas primitivas projetadas especificamente para governar o ciclo de vida do cache:

### 1. Separação entre `static_instruction` e `instruction`

Na configuração do `LlmAgent`, o ADK distingue:

* **`static_instruction`:** Bloco de instruções imutáveis (persona, regras arquiteturais do Densho, definições de formato) posicionado no topo absoluto da requisição, garantindo um prefixo de bytes constante ao longo de toda a sessão.
* **`instruction` (ou `InstructionProvider`):** Instruções dinâmicas avaliadas a cada turno (com acesso ao `ReadonlyContext`), posicionadas *após* o bloco estático e o histórico cacheado, permitindo adaptação contextual sem invalidar o prefixo consolidado.

### 2. Configuração Declarativa via `ContextCacheConfig`

No objeto `App`, a classe `ContextCacheConfig` permite parametrizar determinísticamente a política de cache em nível de aplicação:

* **`min_tokens`:** Limiar mínimo de tokens no prefixo para justificar a criação de uma entrada de cache (evitando overhead em requisições curtas).
* **`ttl_seconds`:** Tempo de vida (*Time-to-Live*) do conteúdo cacheado antes da expiração.
* **`cache_intervals`:** Número máximo de invocações que podem reutilizar o mesmo cache antes de uma renovação forçada, equilibrando consistência e custo.

A telemetria de cada resposta (`Event.cache_metadata` e `LlmResponse.usage_metadata`) expõe se o prefixo foi apenas mapeado (*fingerprinted*) ou efetivamente reutilizado (`is_active`), permitindo auditar a eficiência do *harness* em produção.

## 2.6 Compressão de Contexto (*Context Compaction*) e Continuidade

Mesmo com externalização de artefatos e escopos de estado rigorosos, sessões agênticas de longa duração eventualmente acumulam dezenas de invocações. Para impedir o estouro da janela de contexto e a degradação de raciocínio, o ADK implementa nativamente a **Compressão de Contexto (`Context Compaction`)** configurável no nível do `App`.

O mecanismo opera como uma janela deslizante de sumarização assíncrona sobre o fluxo de eventos da `Session`:

```
Invocações:  [Inv 1] [Inv 2] [Inv 3] [Inv 4] [Inv 5] [Inv 6] [Inv 7]
             └──────────┬──────────┘
                        ▼ (Intervalo = 3)
             [Resumo Compactado 1..3] ──(Overlap = 1)──┐
                                                       ▼
                                     [Inv 3] [Inv 4] [Inv 5] [Inv 6]
                                     └──────────────┬──────────────┘
                                                    ▼
                                         [Resumo Compactado 3..6]
```

Dois parâmetros determinísticos controlam o algoritmo:

* **`compaction_interval`:** Número de invocações concluídas que disparam um ciclo de compactação.
* **`overlap_size`:** Número de invocações anteriores preservadas na fronteira de transição para evitar perda de continuidade semântica entre blocos sumarizados.

Quando o gatilho é atingido, um sumarizador dedicado (`LlmEventSummarizer`, customizável pelo engenheiro) condensa os eventos brutos em um evento de resumo persistido no histórico, substituindo os turnos antigos na visão enviada ao modelo nas chamadas subsequentes, sem destruir o log bruto de auditoria. O ADK expõe ainda o gancho `before_context_compaction` (via `Plugins`), permitindo inspecionar ou preservar invariantes críticas antes que a sumarização ocorra.

## 2.7 Fontes Determinísticas Externas: Integração com MCP

Na engenharia agêntica moderna, o contexto não reside apenas na memória interna do *harness*, mas também em sistemas externos (repositórios de código, bancos de esquemas, ferramentas de observabilidade). O suporte nativo do Google ADK ao **Model Context Protocol (`McpToolset`)** padroniza a ingestão determinística de contexto externo.

Ao conectar servidores MCP ao `LlmAgent` (com filtros explícitos de ferramentas via `tool_filter`), o *harness* controla exatamente quais capacidades e esquemas são expostos ao modelo em cada nó do grafo. Em vez de carregar documentação extensa no *prompt* inicial (*eager loading*), o agente consulta recursos MCP sob demanda (*just-in-time context retrieval*), mantendo o vetor de tokens $C_t$ estritamente proporcional à necessidade imediata da subtarefa.

## 2.8 Síntese Arquitetural: Os Quatro Pilares de Contexto no Densho

Consolidando os mecanismos do Google ADK com os achados de engenharia agêntica de 2026 (GitHub Blog e pesquisas sobre *Meta Context Engineering*), a arquitetura de contexto do **Densho** obedece a quatro regras de ouro:

1. **Isolamento de Escopo por Padrão:** Toda variável intermediária de pipeline nasce com prefixo `temp:`. Somente dados que exigem continuidade conversacional são promovidos ao estado de sessão ou `user:`.
2. **Regra do Limiar de Payload:** Nenhuma ferramenta retorna blocos extensos de texto ou binários diretamente no `FunctionResponse`. Payloads acima de um limiar definido são gravados via `ArtifactService`, retornando ao modelo apenas o identificador do artefato e um resumo estruturado de metadados.
3. **Imutabilidade de Prefixo (`static_instruction`):** Diretrizes arquiteturais e regras de domínio residem exclusivamente em `static_instruction`, preservando a integridade do *KV-Cache* ao longo de laços de refinamento.
4. **Compactação Governada com Sobreposição:** Sessões longas operam com `ContextCompaction` habilitado e `overlap_size >= 1`, garantindo que o crescimento da janela de contexto seja sublinear em relação ao número de turnos executados.

## 2.9 Referências Bibliográficas e Documentação Técnica

1. **Google Agent Development Kit (ADK) — Documentação Oficial:**
   * *Agent Context: Conversational Context & Instruction Providers.* Disponível em: `https://adk.dev/context/`
   * *Sessions & State Management (`temp:`, `user:`, `app:` Scopes).* Disponível em: `https://adk.dev/sessions/state/`
   * *Artifacts & `BaseArtifactService` Versioning.* Disponível em: `https://adk.dev/artifacts/`
   * *Context Compression (`ContextCompaction` & Summarizers).* Disponível em: `https://adk.dev/context/compaction/`
   * *Model Context Caching (`ContextCacheConfig` & `static_instruction`).* Disponível em: `https://adk.dev/context/caching/`
   * *Model Context Protocol (MCP) Tools Integration.* Disponível em: `https://adk.dev/tools-custom/mcp-tools/`

2. **GitHub Blog & Engenharia Agêntica (2026):**
   * Basava, S.; Castro, C. *Evaluating performance and efficiency of the GitHub Copilot agentic harness across models and tasks.* The GitHub Blog, Junho de 2026. Disponível em: `https://github.blog/ai-and-ml/github-copilot/evaluating-performance-and-efficiency-of-the-github-copilot-agentic-harness-across-models-and-tasks/`
   * Liffen, N.; Holleran, P. *Beyond code generation: A developer's guide to agentic engineering.* The GitHub Blog, Novembro de 2026. Disponível em: `https://blog.github.com/ai-and-ml/github-copilot/beyond-code-generation-a-developers-guide-to-agentic-engineering/`

3. **Pesquisa Acadêmica & Padrões de Engenharia de Contexto (2025–2026):**
   * Ye, H.; He, X.; Arak, V.; Dong, H.; Song, G. *Meta Context Engineering via Agentic Skill Evolution.* Proceedings of ICML 2026 / arXiv:2601.21557, 2026.
   * Anthropic Engineering. *Effective Context Engineering for AI Agents.* Anthropic Technical Blog, Setembro de 2025.
