---
title: "Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching"
description: "Arquitetura de hierarquia de contexto inspirada no Google ADK, separação entre estado estruturado e histórico, lazy-loading de artefatos, compactação e prefix caching."
status: mastered
tags:
  - architecture
  - context-engineering
  - google-adk
  - state-management
  - caching
  - ai-agents
---

# Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e *Caching*

> *"A janela de contexto de um modelo não é um disco ilimitado de append-only; ela é memória física cara, escassa e volátil que exige paginação, localidade e hierarquia."*

Sistemas autônomos baseados em *Large Language Models* (LLMs) falham em sessões prolongadas menos por limitações de raciocínio do modelo fundacional e mais por uma falha clássica de arquitetura de sistemas: tratar a janela de contexto como um arquivo de log infinito onde toda saída de ferramenta, payload JSON e turno conversacional é concatenado indefinidamente.

Este pergaminho formaliza a **Engenharia de Contexto** sob a lente da teoria de **Memória Virtual** de sistemas operacionais e desconstrói a hierarquia de quatro camadas de armazenamento, *lazy-loading* de artefatos, compactação semântica e reaproveitamento de *KV-Cache* adotada por *runtimes* modernos como o **Google Agent Development Kit (ADK)**.

---

## Parte I — A Janela de Contexto como Memória Física Finita

### 1. O Modelo de *Working Set* Aplicado a LLMs

Em 1968, Peter Denning formulou o **Working Set Model** para resolver o problema de *thrashing* em sistemas de memória virtual: em qualquer instante $t$, um processo necessita apenas de um subconjunto ativo e compacto de páginas referenciadas recentemente ($W(t, \Delta)$) residente na memória física rápida (RAM), enquanto o restante do espaço de endereçamento permanece em armazenamento secundário e é paginado sob demanda.

Na arquitetura de agentes, a analogia é estruturalmente exata:

* **Janela de Contexto = Memória Física Escassa (`L1/RAM`):** cada token presente na entrada sofre autoatenção com custo computacional e de memória quadrático $O(n^2)$ na camada de *prefill* e degradação posicional empírica (*Lost in the Middle*).
* **Armazenamento Externo = Disco Secundário (*Backing Store*):** bancos de sessão, repositórios de artefatos binários e índices semânticos armazenam megabytes ou gigabytes de histórico fora do fluxo ativo de tokens.

A cada passo $t$, o compilador de *runtime* do agente monta o *working set* da requisição na forma de um vetor delimitado:

$$C_t = \left[ I_{\text{static}} \;\Vert\; I_{\text{dynamic}}(S_t) \;\Vert\; H_{1:t-1} \;\Vert\; O_{\text{tools}, t} \right]$$

Onde $I_{\text{static}}$ representa instruções imutáveis, $I_{\text{dynamic}}(S_t)$ diretrizes parametrizadas pelo estado atual $S_t$, $H_{1:t-1}$ o histórico condensado de turnos anteriores e $O_{\text{tools}, t}$ as observações estritamente necessárias retornadas pelas ferramentas.

### 2. Concatenação *Append-Only* vs. Compilação Estruturada de Contexto

| Dimensão Arquitetural | Concatenação Bruta *Append-Only* | Compilação Estruturada de Contexto |
| :--- | :--- | :--- |
| **Modelo mental** | Histórico único plano de strings concatenadas até estourar o limite da janela. | Hierarquia de armazenamento em camadas compilada por turno sob orçamento rígido de tokens. |
| **Payloads pesados** | Despejados integralmente no histórico e reenviados em todos os turnos futuros. | Externalizados por referência (*pass-by-reference*) e carregados sob demanda (*lazy-loading*). |
| **Passagem de estado** | Subagentes tentam inferir variáveis a partir de prosa conversacional ambígua. | Estado tipado em chave-valor (`State`) lido de forma determinística por predicados e templates. |
| **Eficiência de inferência** | Crescimento linear contínuo de tokens de entrada e invalidação frequente de cache. | Prefixo estático imutável maximizando acertos de *KV-Cache* e latência estável. |

---

## Parte II — Hierarquia de Estado: `Sessions`, `State`, `Memory` e `Artifacts`

Para evitar que toda informação transite pelo canal caro do histórico conversacional, *runtimes* maduros como o Google ADK separam o estado de execução em quatro camadas ortogonais com ciclos de vida e políticas de visibilidade distintas:

### 1. Sessão (`Session` & `Events`)
A `Session` encapsula a linha de execução corrente e mantém um log imutável *append-only* de objetos `Event` geridos pelo `SessionService` (`InMemorySessionService`, serviços relacionais em banco ou gerenciados). Cada evento registra autoria, conteúdo, chamadas/respostas de ferramentas e deltas transacionais (`EventActions.state_delta` e `artifact_delta`). Essa arquitetura garante atomicidade entre o histórico conversacional e as mutações de estado, habilitando reprodução determinística (*replay*) e retrocesso controlado (*rewind*).

### 2. Estado Estruturado (`State`)
Memória de trabalho tipada em chave-valor associada à sessão e particionada por **prefixos de escopo** que governam ciclo de vida e isolamento:

* **Sem prefixo (Escopo de Sessão):** persiste apenas durante a conversa ativa (`session_id`), isolando flags de progresso e etapas de fluxo.
* **`user:` (Escopo de Usuário):** compartilhado entre todas as sessões de um mesmo `user_id` dentro da aplicação (preferências e perfil).
* **`app:` (Escopo de Aplicação):** estado global compartilhado entre todos os usuários e sessões (configurações e parâmetros de tenant).
* **`temp:` (Escopo Temporário de Invocação):** existe estritamente durante o turno corrente e é descartado automaticamente pelo `Runner` ao término da invocação — ideal para dados intermediários em pipelines determinísticos sem poluir turnos futuros.

Ao separar o `State` da prosa conversacional, o roteamento entre nós do grafo lê chaves tipadas diretamente, sem depender de interpretação probabilística de mensagens anteriores.

### 3. Memória Transversal (`Memory`)
Gerida pelo `MemoryService`, atua como camada de recuperação episódica e semântica de longo prazo entre múltiplas sessões passadas. Em vez de injetar históricos antigos na janela ativa, o agente consulta a memória sob demanda por meio de ferramentas dedicadas (como `search_memory` / `load_memory`), trazendo apenas fragmentos pertinentes ao problema corrente.

### 4. Artefatos (`Artifacts` — *Lazy-Loading* e *Pass-by-Reference*)
Geridos pelo `ArtifactService` (`InMemoryArtifactService`, `FileArtifactService`, `GcsArtifactService`), externalizam arquivos binários, relatórios extensos, conjuntos de dados CSV/Parquet ou *logs* de milhares de linhas fora do fluxo de tokens da conversa:

* Ao gravar via `save_artifact(filename, part)` usando `google.genai.types.Part` (`data` + `mime_type`), o serviço versiona automaticamente o arquivo (`v0`, `v1`, `v2`...) e suporta escopo de sessão ou de usuário (`user:`).
* O histórico de eventos registra apenas a referência leve (`artifact_delta`), mantendo os bytes fora da RAM de contexto.
* Quando estritamente necessário, ferramentas ou *callbacks* invocam `list_artifacts()` e `load_artifact(filename, version)` para injetar apenas o recorte requerido no turno ativo.

### Topologia de Compilação do *Working Set*

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    S["1. Session & Events (Log Imutável Append-Only)"] --> C["Runtime Context Compiler (Orçamento de Tokens)"]
    ST["2. State Tipado (session / user: / app: / temp:)"] -->|"Templates e Predicados"| C
    M["3. MemoryService (Busca Semântica / Lexical Cross-Session)"] -->|"Consultas Sob Demanda"| C
    AR["4. ArtifactService (Binários e Payloads Versionados)"] -->|"Lazy-Loading (Handles & Slices)"| C
    C -->|"Prefixo Estático + Sufixo Dinâmico"| W["Janela Ativa Compilada C_t (RAM do LLM)"]
```

---

## Parte III — Compactação Semântica e *Model Context Caching*

### 1. Compactação de Contexto (*Sliding Window Summarization*)
Mesmo com externalização de artefatos e escopo `temp:`, fluxos autônomos de longa duração acumulam dezenas de invocações em `Events`. Para manter o crescimento de $H_{1:t-1}$ sublinear, o mecanismo de **Context Compaction** (`EventsCompactionConfig`) executa sumarização assíncrona em janela deslizante parametrizada por dois controles determinísticos:

* **`compaction_interval`:** número de novas invocações concluídas que disparam um ciclo de compactação sobre os eventos anteriores.
* **`overlap_size`:** número de invocações da janela anterior preservadas na fronteira de transição, evitando perda de continuidade semântica entre resumos consecutivos.

A compactação substitui os turnos antigos na visão enviada ao modelo por um evento de resumo, preservando o log bruto original intacto para auditoria.

### 2. Reaproveitamento de Prefixo / *KV-Cache* (*Model Context Caching*)
Na camada de inferência de modelos modernos (conforme formalizado por sistemas de paginação de *KV-Cache* como o *PagedAttention* de Kwon et al., 2023), recomputar matrizes Key-Value para milhares de tokens idênticos a cada turno desperdiça computação e eleva o *Time-to-First-Token* (TTFT).

O padrão de **Model Context Caching** (`ContextCacheConfig` com `min_tokens`, `ttl_seconds` e `cache_intervals`) divide a janela compilada $C_t$ em duas regiões com taxas de mutação distintas:

* **Prefixo Estático Imutável (`static_instruction` + esquemas de ferramentas + manuais de referência):** fixado no topo absoluto da requisição para manter o *hash* de prefixo constante entre turnos e maximizar o *Cache Hit Ratio*.
* **Sufixo Dinâmico Mutável (`instruction` / `InstructionProvider` + `State` + último turno):** anexado apenas após o bloco cacheado, permitindo adaptação contextual sem invalidar os blocos de *KV-Cache* já computados.

### 3. Quadro Comparativo de Estratégias de Otimização de Contexto

| Estratégia | Impacto na Latência (TTFT / I/O) | Economia de Tokens | Fidelidade da Informação | Modo de Falha Predominante |
| :--- | :--- | :--- | :--- | :--- |
| **Compactação de Contexto** | Reduz TTFT em sessões longas; custo assíncrono periódico do sumarizador. | Alta em históricos extensos (crescimento sublinear). | **Lossy:** preserva síntese semântica, mas descarta detalhes literais antigos. | Perda de restrições sutis ou números exatos em turnos antigos se `overlap_size` for insuficiente. |
| **Externalização em Artefatos** | Zero impacto no TTFT até a chamada explícita de `load_artifact`. | Máxima para payloads pesados (remove KB/MB do fluxo contínuo). | **Lossless:** conteúdo binário ou textual íntegro e versionado no storage. | Esquecimento de carregar o artefato quando necessário ou leitura tardia sem paginação. |
| **Recuperação *Just-in-Time* (MCP)** | Adiciona latência local ou de rede pontual na chamada da ferramenta. | Alta: evita carregar múltiplos repositórios ou documentos no prefixo inicial. | **Lossless** nos trechos e linhas efetivamente recuperados. | Falha de busca (*miss*) por consulta mal formulada ou *chatty tool loops* excessivos. |
| **Prefix / *KV-Cache*** | Redução drástica de TTFT ao pular o recálculo de *prefill* do prefixo. | Não reduz contagem nominal de tokens na janela, mas reduz custo por token cacheado. | **Lossless:** exatamente a mesma semântica computacional do prefixo completo. | Invalidação silenciosa (*cache busting*) causada por qualquer mutação antes do sufixo dinâmico. |

---

## Parte IV — Antipadrões de Gestão de Estado e Regras de Disciplina

### 1. Antipadrões Recorrentes

* ***The Chatty Payload Anti-Pattern*:** retornar um JSON bruto de $500\text{ KB}$ ou um log inteiro diretamente no retorno de uma ferramenta (`FunctionResponse`). Esse bloco fica ancorado na `Session` e é pago e reprocessado em todos os turnos subsequentes até o colapso da janela.
* ***Cache Busting* por Mutação Dinâmica de Prefixo:** interpolar *timestamps* correntes (`now()`), contadores de turno ou UUIDs aleatórios no topo da instrução de sistema. Um único byte alterado no início de $C_t$ invalida todo o *KV-Cache* restante do prefixo a cada iteração.
* **Acoplamento Implícito de Estado (*Implicit State Coupling*):** obrigar subagentes posteriores em um pipeline a extrair variáveis de negócio reinterpretando o texto livre gerado pelo agente anterior, em vez de gravar e ler chaves tipadas explícitas em `State` (preferencialmente `temp:` quando restrito à invocação).

### 2. Invariantes Arquiteturais para *Runtimes* com Estado

1. **Orçamento rígido e limiar de externalização:** toda ferramenta possui um limite determinístico de tamanho de retorno; saídas acima do limiar são persistidas em `ArtifactService`, devolvendo ao modelo apenas o identificador versionado e um sumário estrutural.
2. **Segregação estrita entre prefixo e sufixo:** regras de domínio, contratos de saída e definições de ferramentas pertencem exclusivamente ao bloco imutável (`static_instruction`), isolando qualquer variável dinâmica para o sufixo final.
3. **Escopo mínimo por padrão (`temp:` *first*):** dados intermediários entre etapas de um mesmo turno nascem em `temp:` e nunca vazam para o estado persistente de sessão ou usuário sem promoção explícita.
4. **Compactação governada com sobreposição:** fluxos autônomos longos operam com compactação configurada e `overlap_size >= 1`, preservando a continuidade semântica entre blocos sumarizados sem destruir a trilha bruta de auditoria.

---

## Referências e Leituras Recomendadas

### Hierarquia de Memória, Sistemas Operacionais e Serving de LLMs

* **DENNING, Peter J.** *The Working Set Model for Program Behavior*. Communications of the ACM, v. 11, n. 5, p. 323–333, maio 1968. *(Formulação clássica de localidade de referência, working set e prevenção de thrashing em memória virtual).*
* **KWON, Woosuk et al.** *Efficient Memory Management for Large Language Model Serving with PagedAttention*. Proceedings of the 29th ACM Symposium on Operating Systems Principles (SOSP '23), p. 611–626, out. 2023. *(Gerenciamento de blocos de KV-Cache inspirado em paginação de memória virtual).*

### Documentação Arquitetural de Referência (Google ADK)

* **GOOGLE.** *Agent Development Kit (ADK) Documentation — Agent Context, Sessions, State, Artifacts & Context Caching*. Disponível em: [https://google.github.io/adk-docs/](https://google.github.io/adk-docs/). *(Especificação oficial de `SessionService`, escopos `temp:`/`user:`/`app:`, `ArtifactService`, `EventsCompactionConfig` e `ContextCacheConfig`).*

### Pergaminhos Relacionados

* **CARVALHO, Caio.** *Memória Arquitetural Local-First, Indexação Lexical e MCP*. Densho, 2026. Disponível em: [Memória Arquitetural Local-First, Indexação Lexical e MCP](local-first-architectural-memory-mcp.md).
* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](../ai-agents/agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Modernização de Legados com IA — Escala de Segurança L0 a L4 e Skills Híbridas*. Densho, 2026. Disponível em: [Modernização de Legados com IA](../ai-agents/legacy-modernization-with-ai.md).
* **CARVALHO, Caio.** *Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK*. Densho, 2026. Disponível em: [Estado de Agentes como Projeção de Eventos no Google ADK](../ai-agents/agent-state-as-event-projection-adk.md).
