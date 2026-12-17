---
title: "Observabilidade e Tracing Semântico em Sistemas Agênticos"
description: "Por que logs clássicos falham em fluxos não-determinísticos, anatomia de traces hierárquicos com OpenTelemetry, atribuição granular de latência e custo e amostragem tail-based."
status: mastered
tags:
  - architecture
  - observability
  - opentelemetry
  - tracing
  - google-adk
  - ai-agents
---

# Observabilidade e *Tracing* Semântico em Sistemas Agênticos

> *"Um sistema agêntico pode responder `HTTP 200 OK` em dois segundos enquanto alucina premissas, escolhe a ferramenta errada e incinera o orçamento de tokens. Quando o transporte permanece verde e a semântica colapsa, apenas a reconstrução causal da trajetória revela o que realmente aconteceu."*

Em serviços web determinísticos, a saúde operacional é capturada com precisão por métricas agregadas de borda — taxa de requisições, latência de resposta e contagem de códigos `5xx` — combinadas a linhas planas de log emitidas durante o processamento de cada requisição. Em sistemas agênticos baseados em *Large Language Models* (LLMs), essa infraestrutura torna-se cega: o fluxo de controle deixa de ser um grafo estático compilado em código e passa a ser decidido dinamicamente em tempo de execução por uma política estocástica intercalada com chamadas de ferramentas, recuperação de memória e barreiras de validação.

Este pergaminho estabelece os fundamentos teóricos e arquiteturais da **observabilidade e do *tracing* semântico** para sistemas agênticos distribuídos: explica por que o monitoramento clássico e logs textuais planos falham sob execução não-determinística, formaliza a árvore causal de *traces* e *spans* sob as convenções semânticas do **OpenTelemetry GenAI**, modela a atribuição matemática de custo e latência de caminho crítico e especifica os invariantes de cardinalidade, redação de PII, amostragem *tail-based* e instrumentação orientada a aspectos adotada em *runtimes* como o **Google Agent Development Kit (ADK)**.

---

## Parte I — Por que a Observabilidade Clássica Falha em Sistemas Estocásticos

### 1. Os Quatro Sinais de Ouro vs. Falhas Semânticas Silenciosas

Na disciplina clássica de *Site Reliability Engineering* (Beyer et al., 2016), a saúde de um serviço de requisição-resposta é governada pelos **Quatro Sinais de Ouro (*Four Golden Signals*)**: **Latência**, **Tráfego**, **Erros** e **Saturação**. Esse modelo pressupõe acoplamento forte entre falha funcional e falha de transporte ou infraestrutura: se uma consulta SQL falha ou uma API externa cai, a exceção propaga-se até a borda como um código `HTTP 5xx`, disparando alertas determinísticos.

Um *agentic loop* com estado rompe essa equivalência fundamental ao introduzir o fenômeno do **sucesso de transporte com falha semântica**. Uma invocação pode completar normalmente — retornando `HTTP 200 OK` dentro de $2\text{ s}$ e com zero exceções no processo — enquanto exibe patologias graves em sua trajetória interna:

* **Alucinação fundamentada ou fabricação de argumentos:** o modelo ignora a ausência de evidências na resposta de uma ferramenta ou inventa parâmetros plausíveis sem violar o esquema de transporte.
* **Desvio de política ou seleção incorreta de ferramenta:** o agente escolhe uma ferramenta de leitura genérica em vez da ferramenta especializada, ou entra em um desvio de raciocínio que contorna o objetivo do usuário.
* **Degradação econômica silenciosa:** para responder a uma consulta simples, o agente dispara cinco turnos iterativos com payloads redundantes, consumindo dez vezes o orçamento esperado de tokens sem ultrapassar o *timeout* da requisição.

Sob a ótica exclusiva dos Quatro Sinais de Ouro, o sistema aparenta estar perfeitamente saudável. A falha não está na infraestrutura de entrega, mas na **trajetória de decisão** que produziu a resposta.

### 2. Monitoramento (*Monitoring*) vs. Observabilidade (*Observability*)

A distinção formal formulada por Majors, Fong-Jones e Miranda (2022) explica por que painéis tradicionais não resolvem falhas agênticas:

* **Monitoramento (*Monitoring*):** é a prática reativa de rastrear **incógnitas conhecidas (*known-unknowns*)** — falhas antecipadas em tempo de projeto para as quais definimos previamente métricas agregadas, séries temporais de baixa cardinalidade e limiares estáticos de alerta (ex.: *"CPU acima de 85%"* ou *"taxa de HTTP 500 > 1%"*).
* **Observabilidade (*Observability*):** é uma propriedade arquitetural do sistema que mede o quão bem conseguimos inferir e explicar estados internos de **falhas inéditas e imprevisíveis (*unknown-unknowns*)** exclusivamente a partir dos sinais de telemetria emitidos externamente — **sem precisar alterar código ou realizar novo *deploy*** para adicionar `print` ou novos contadores.

Sistemas agênticos são geradores contínuos de *unknown-unknowns* porque o espaço de combinações entre entradas em linguagem natural, estado acumulado de sessão, saídas externas de ferramentas e amostragem probabilística é virtualmente infinito. Depurar um comportamento anômalo exige cruzar dimensões arbitrárias (*qual modelo, qual versão de instrução, qual ferramenta falhou, qual tamanho de contexto, qual usuário e qual turno específico*), algo impossível em painéis pré-agregados.

### 3. Por que Logs Textuais Planos Colapsam sob Concorrência e Múltiplos Turnos

A reação inicial de muitas equipes é registrar eventos em arquivos de texto ou JSON plano (*flat unstructured/semi-structured logs*). Essa abordagem colapsa em produção diante de três características estruturais de agentes modernos:

1. **Perda de causalidade em múltiplos turnos:** uma única requisição do usuário desdobra-se em múltiplos turnos de raciocínio, *retries* após erros de validação e chamadas encadeadas a subagentes. Logs planos formam uma sequência linear cronológica que não preserva a relação **pai–filho (*parent–child*)** nem distingue facilmente qual turno de inferência originou qual execução de ferramenta.
2. **Entrelaçamento concorrente (*fan-out/fan-in*):** quando um agente despacha múltiplas ferramentas em paralelo (por exemplo, via `asyncio.TaskGroup` no mesmo *event loop*) ou atende dezenas de sessões simultâneas no mesmo processo, as linhas emitidas em `stdout` entrelaçam-se arbitrariamente. Reconstruir a árvore de execução de uma única sessão exige correlação manual frágil por expressões regulares.
3. **Incapacidade de agregação hierárquica:** logs isolados registram instantes pontuais, mas não modelam **duração estruturada de subárvores** nem permitem calcular automaticamente quanto da latência total ou do custo financeiro de uma invocação pertence a um ramo específico do grafo de execução.

---

## Parte II — Anatomia de *Traces*, *Spans* Hierárquicos e Convenções Semânticas

### 1. Árvore Causal de Execução (*Distributed Trace*)

Conforme formalizado pela arquitetura **Dapper** (Sigelman et al., 2010), a unidade primária de observabilidade causal é o **Distributed Trace**: um grafo acíclico dirigido (DAG) — tipicamente uma árvore enraizada — de unidades temporais de trabalho denominadas **Spans**. Todos os *spans* pertencentes à mesma execução compartilham um `trace_id` global único e ligam-se entre si por referências explícitas `parent_span_id`, carregando início, duração, estado de conclusão (`OK` / `ERROR`), eventos pontuais com *timestamp* e dicionários estruturados de atributos.

Em um *runtime* agêntico, essa árvore espelha exatamente as fronteiras de transição do ciclo de execução, segregando responsabilidade computacional, latência e custo por categoria semântica de *span*:

* **Root Span (`agent.run` / `invoke_agent`):** delimita toda a invocação de ponta a ponta iniciada pelo usuário ou orquestrador. Registra duração total (*wall-clock*), status final, motivo de encerramento (parada natural, limite de passos, curto-circuito de política ou erro), identificadores de correlação (`session.id`, `invocation.id`, `gen_ai.agent.name`) e totais consolidados de custo e tokens.
* **Child Span `llm.call` (Inferência de Modelo — `SpanKind.CLIENT`):** encapsula cada chamada individual ao provedor de inferência. Captura modelo solicitado e respondido (`gen_ai.request.model`, `gen_ai.response.model`), hiperparâmetros (`gen_ai.request.temperature`), razão de parada (`gen_ai.response.finish_reasons`), contagem granular de tokens (`gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens`) e marcadores temporais internos como o instante do primeiro token recebido (*TTFT*).
* **Child Span `tool.execute` (Execução de Ferramenta — `SpanKind.INTERNAL` / `CLIENT`):** envolve a validação de argumentos e o despacho determinístico de uma ferramenta local ou remota. Registra o nome da ferramenta (`gen_ai.tool.name`), o identificador da chamada (`gen_ai.tool.call.id`), o resultado da validação de esquema (ex.: sucesso ou erro de contrato Pydantic), a latência própria de execução e o tamanho do payload retornado ao contexto.
* **Child Span `memory.retrieve` (Recuperação de Memória/Contexto):** mensura consultas ao `MemoryService`, índices lexicais/vetoriais ou carregamento sob demanda de artefatos (`ArtifactService`). Registra latência da consulta, número de registros recuperados (*hits*) e seletividade, permitindo isolar gargalos de recuperação do tempo de inferência.
* **Child Span `callback.guard` (Guardiões e Políticas Determinísticas — `SpanKind.INTERNAL`):** instrumenta os ganchos determinísticos executados antes e depois de chamadas ao modelo ou ferramentas — validação *Zero-Trust* de entradas/saídas, verificação de orçamento de passos e detecção de ciclos degenerados — explicitando se o guardião permitiu a passagem ou aplicou **curto-circuito (*short-circuit*)**.

### 2. Convenções Semânticas OpenTelemetry GenAI e *W3C Trace Context*

Sem um vocabulário padronizado, cada biblioteca de agentes inventa chaves incompatíveis (`prompt_tokens` vs. `input_tokens`, `model` vs. `llm_name`), fragmentando consultas e impedindo a correlação automática entre frameworks. As **OpenTelemetry GenAI Semantic Conventions** estabelecem um contrato neutro em relação a fornecedores (*vendor-neutral*) que padroniza nomes de operações, tipos de *span* e atributos críticos:

* **Operações Canônicas (`gen_ai.operation.name`):** valores normativos como `invoke_agent`, `execute_tool`, `chat`, `generate_content` e `retrieval` permitem que coletores e plataformas de análise reconheçam imediatamente a natureza de cada *span*, independentemente de o agente rodar sobre Google ADK, SDKs nativos de provedores ou um loop próprio em Python.
* **Nomenclatura Estruturada de *Spans*:** segue padrões previsíveis de baixa cardinalidade no título — como `invoke_agent {gen_ai.agent.name}`, `execute_tool {gen_ai.tool.name}` e `{gen_ai.operation.name} {gen_ai.request.model}` — mantendo valores dinâmicos de alta variabilidade estritamente no mapa de atributos.
* **Propagação entre Fronteiras via *W3C Trace Context*:** quando uma ferramenta `tool.execute` invoca um servidor **MCP (*Model Context Protocol*)** remoto, um microserviço de domínio ou um subagente distribuído por HTTP/gRPC, o cabeçalho padrão **`traceparent`** (acompanhado opcionalmente de `tracestate`) propaga `(version, trace-id, parent-id, trace-flags)` através da rede. Assim, os *spans* executados dentro do servidor MCP ou do banco de dados aparecem naturalmente aninhados como filhos diretos do `tool.execute` do agente chamador.

### 3. Topologia Hierárquica de um *Trace* Agêntico

O diagrama a seguir ilustra a árvore causal de uma única execução agêntica com ramificação paralela (*fan-out/fan-in*) e propagação distribuída até um servidor MCP externo:

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    R["Root Span: agent.run / invoke_agent (trace_id, session.id, custo total)"]
    R --> G1["callback.guard (Orçamento, Limite de Passos e Zero-Trust Input)"]
    R --> M1["memory.retrieve / retrieval (Busca de Memória e Contexto)"]
    R --> L1["llm.call #1 / generate_content (Planejamento e Emissão de tool_calls)"]

    L1 -->|"Fan-Out Paralelo (asyncio.TaskGroup)"| T1["tool.execute: local_calc (SpanKind.INTERNAL)"]
    L1 -->|"Fan-Out Paralelo + traceparent W3C"| T2["tool.execute: mcp_query (SpanKind.CLIENT)"]
    T2 -->|"Propagação W3C Trace Context"| MCP["MCP Server Remoto: execute_tool + I/O SQL"]
    L1 -->|"Validação de Contrato"| G2["callback.guard (Pydantic Schema & Policy Check)"]

    T1 -->|"Fan-In"| L2["llm.call #2 / generate_content (Síntese Final com Observações)"]
    MCP -->|"Fan-In"| L2
    G2 -->|"Fan-In"| L2

    L2 --> G3["callback.guard (Verificação de Saída e Redação)"]
    G3 --> OUT["Encerramento do Root Span (status=OK, finish_reason=stop)"]
```

---

## Parte III — Atribuição de Custo, Latência e Diagnóstico de Patologias Agênticas

### 1. Formulação Matemática de Custo e Latência

A telemetria em nível de *span* transforma o custo financeiro e a latência percebida pelo usuário em somatórios e caminhos verificáveis dentro da árvore causal, eliminando estimativas grosseiras no nível da aplicação.

#### Atribuição Granular de Custo por Execução

Dado um *trace* contendo $N$ *spans* do tipo `llm.call` (incluindo chamadas do agente raiz, subagentes delegados e sumarizadores de compactação), o custo monetário total da execução $C_{\text{run}}$ é a soma ponderada sobre cada chamada individual $i$:

$$C_{\text{run}} = \sum_{i=1}^{N} \left( t_i^{\text{in}} p^{\text{in}} + t_i^{\text{cache}} p^{\text{cache}} + t_i^{\text{out}} p^{\text{out}} \right)$$

Onde:

* **$t_i^{\text{in}}$** representa os tokens de entrada não-cacheados (*uncached input tokens*) processados na etapa de *prefill* ao preço unitário $p^{\text{in}}$.
* **$t_i^{\text{cache}}$** representa os tokens de prefixo servidos diretamente a partir do *KV-Cache* (*cache read tokens*) a uma tarifa reduzida $p^{\text{cache}} \ll p^{\text{in}}$.
* **$t_i^{\text{out}}$** representa os tokens gerados na saída (*output/completion tokens*), tipicamente o fator mais caro por token ($p^{\text{out}} > p^{\text{in}}$).

Como cada *span* `llm.call` carrega atributos indicando o modelo utilizado e o subagente proprietário, a árvore permite decompor exatamente qual turno ou delegação respondeu pela maior fração de $C_{\text{run}}$ e auditar a eficiência real de *caching* ($\eta_{\text{cache}, i} = t_i^{\text{cache}} / (t_i^{\text{in}} + t_i^{\text{cache}})$).

#### Decomposição de Latência de Inferência: *TTFT* vs. *Decoding*

Em chamadas *streaming* a modelos de linguagem, a latência total de um *span* `llm.call` divide-se em dois regimes computacionais distintos:

$$L_{\text{llm}, i} = L_{\text{TTFT}, i} + L_{\text{decode}, i} = L_{\text{TTFT}, i} + \frac{t_i^{\text{out}}}{r_{\text{tok}, i}}$$

* **Time-to-First-Token ($L_{\text{TTFT}, i}$):** intervalo entre o envio da requisição e a chegada do primeiro token. Reflete latência de rede, enfileiramento no servidor de inferência e o tempo de **prefill** (dependente do tamanho da janela não-cacheada $t_i^{\text{in}}$).
* **Latência de Decodificação ($L_{\text{decode}, i}$):** tempo gasto na geração autorregressiva dos $t_i^{\text{out}}$ tokens restantes à vazão média $r_{\text{tok}, i}$ (tokens/segundo). Registrar o evento `first_token_received` dentro do *span* separa imediatamente se um gargalo decorre de excesso de contexto enviado na entrada (*prefill* lento) ou de respostas excessivamente verbosas na saída (*decoding* longo).

#### Latência de Caminho Crítico vs. Trabalho Acumulado

Quando o agente executa $m$ ferramentas ou subagentes em paralelo via *fan-out/fan-in*, a soma das durações de todos os *spans* mede o **trabalho computacional acumulado** ($W_{\text{total}}$), mas **não** a latência percebida pelo usuário ($L_{\text{e2e}}$). Seja $\mathcal{P}$ o conjunto de caminhos causais da raiz até o encerramento no grafo de dependências da execução:

$$W_{\text{total}} = \sum_{s \in \mathcal{S}} d(s) \qquad \text{vs.} \qquad L_{\text{e2e}} = \max_{P \in \mathcal{P}} \sum_{s \in P} d(s)$$

Em um bloco estritamente paralelo de $m$ chamadas de ferramenta $\{T_1, \dots, T_m\}$ sincronizadas por uma barreira *fan-in*, a contribuição desse estágio para a latência ponta a ponta é $\max_{j=1..m} d(T_j)$, e não $\sum_{j=1..m} d(T_j)$. Apenas um *trace* hierárquico em cascata (*waterfall*) revela o **caminho crítico (*critical path*)** e distingue paralelismo saudável de contenção oculta.

### 2. Quadro Comparativo dos Pilares de Telemetria em Agentes

| Dimensão Operacional | Logs de Texto Estruturados | Métricas Agregadas (Séries Temporais) | *Tracing* Semântico Distribuído |
| :--- | :--- | :--- | :--- |
| **Suporte à cardinalidade** | Alto (permite IDs livres no corpo do log, mas indexação completa encarece rapidamente). | **Muito baixo** (atributos dinâmicos causam explosão exponencial de séries no TSDB). | **Alto nos atributos de *span*** (`session.id`, `user.id`, `tool.call.id`), indexados fora do TSDB. |
| **Reconstrução causal** | Fraca; exige *joins* manuais por `correlation_id` sem árvore nativa de dependências. | Nenhuma; contadores e histogramas perdem a ordem temporal e o parentesco entre etapas. | **Nativa** via `trace_id` e `parent_span_id`, preservando hierarquia e propagação W3C. |
| **Atribuição de custo e latência** | Aproximada; difícil somar custos por subárvore ou calcular caminho crítico em paralelo. | Agregada apenas no nível de serviço/modelo, sem isolamento por trajetória específica. | **Exata por *span* e subárvore**, separando TTFT, *decoding*, cache e caminho crítico. |
| ***Overhead* de ingestão** | Moderado a alto quando registra payloads textuais extensos de conversa. | Baixíssimo (pré-agregação em memória por janela temporal fixa). | Moderado; controlado em produção por redação de payloads e amostragem *tail-based*. |
| **Papel típico no diagnóstico** | Auditoria pontual de eventos específicos e depuração local em desenvolvimento. | Alertas de SLO, taxas globais de erro, consumo agregado e planejamento de capacidade. | **Análise de causa raiz (*root-cause analysis*)** de falhas inéditas, loops e regressões de latência/custo. |

### 3. Assinaturas Visuais de Patologias Agênticas no *Trace*

A inspeção da cascata (*waterfall*) e dos atributos semânticos de um *trace* permite diagnosticar patologias agênticas recorrentes por suas assinaturas estruturais:

1. ***Token Amplification / Context Bloat* (Amplificação de Contexto):** na sequência de *spans* `llm.call #1`, `llm.call #2`, ..., `llm.call #k` dentro do mesmo `agent.run`, observa-se crescimento monotônico abrupto de `gen_ai.usage.input_tokens` ($t_1^{\text{in}} \ll t_2^{\text{in}} \ll \dots \ll t_k^{\text{in}}$) frequentemente acompanhado por aumento progressivo de $L_{\text{TTFT}, i}$ e queda na proporção de *cache read*. A assinatura visual aponta imediatamente para o `tool.execute` precedente que despejou um JSON bruto ou log extenso na janela de contexto sem externalização nem truncamento.
2. ***Degenerate Retry Loops* (Ciclos Degenerados de Retentativa):** o *waterfall* exibe um padrão repetitivo em "escada" alternando pares `llm.call` $\rightarrow$ `tool.execute` com o mesmo `gen_ai.tool.name`, assinatura idêntica de argumentos e status repetido de erro de validação ou observação vazia. O *trace* revela que o agente não está avançando o estado e que o *circuit breaker* de detecção de ciclos ou a ergonomia da ferramenta (ACI) falhou em orientar a correção.
3. ***Hidden Tail Latency* (Latência de Cauda Oculta no Paralelismo):** médias de latência ou histogramas agregados por ferramenta mascaram o impacto de retardatários (*stragglers*). No *waterfall* de um estágio *fan-out/fan-in*, $m-1$ *spans* `tool.execute` concluem em $80\text{ ms}$, enquanto um único *span* `tool.execute` (por exemplo, um servidor MCP sem *timeout* ou sofrendo contenção de *pool*) estende-se por $9\text{ s}$, aprisionando toda a barreira de sincronização e dominando integralmente o caminho crítico $L_{\text{e2e}}$.

---

## Parte IV — Privacidade, Cardinalidade, Amostragem e Instrumentação via Aspectos

### 1. Explosão de Cardinalidade (*Cardinality Explosion*)

Um dos erros mais custosos ao instrumentar agentes com OpenTelemetry é promover identificadores de alta variabilidade a rótulos (*labels/dimensions*) de **métricas** em bancos de séries temporais (TSDBs como Prometheus ou Mimir). Em um TSDB, cada combinação única de pares chave-valor de rótulos materializa uma série temporal física distinta no índice em memória:

$$\text{Número de Séries} \le \prod_{j=1}^{k} |V_j|$$

Se `user_id`, `session_id`, `invocation_id` ou `prompt_hash` forem anexados como atributos de uma métrica de contagem de tokens, o índice explode linearmente com o tráfego até esgotar memória e derrubar a infraestrutura de coleta. A regra arquitetural é estrita:

* **Atributos de Métricas (Baixa Cardinalidade / Domínio Finito):** restritos a dimensões limitadas e previsíveis, como `gen_ai.operation.name`, `gen_ai.request.model`, `gen_ai.agent.name`, `gen_ai.tool.name` e `status`.
* **Atributos de *Spans* (Alta Cardinalidade):** identificadores únicos e dinâmicos (`session.id`, `user.id`, `gen_ai.tool.call.id`, hashes de argumentos, contagens exatas de execução) pertencem exclusivamente aos **atributos de *spans*** em *traces* distribuídos.

### 2. Redação e Higiene de PII (*Redaction & PII Hygiene*)

Mensagens de usuários, históricos de sessão e retornos de ferramentas frequentemente contêm dados pessoais sensíveis (PII), segredos de API, documentos fiscais ou informações proprietárias. Capturar corpos integrais de *prompts* e respostas em *traces* transforma o backend de observabilidade em um repositório sombra de dados sensíveis fora das políticas de retenção da aplicação.

* **Captura de conteúdo desativada por padrão em produção:** flags de captura completa de texto (como a opção de registrar o conteúdo integral das mensagens em *spans* do Google ADK) devem permanecer habilitadas apenas em desenvolvimento local ou sessões controladas de depuração (*opt-in*), nunca irrestritamente em produção.
* **Saneamento na fronteira do exportador (*Exporter Boundary*):** quando metadados de entrada ou parâmetros de ferramentas precisarem ser inspecionados, a redação determinística ocorre em um `SpanProcessor` local ou no *OpenTelemetry Collector* **antes** de os dados deixarem o perímetro confiável — substituindo corpos textuais por tamanho em bytes, *hashes* criptográficos para correlação de duplicatas, listas de chaves presentes e referências versionadas a artefatos protegidos, além de mascaramento por regex/classificadores para padrões como CPF, tokens Bearer e e-mails.

### 3. Amostragem *Head-Based* vs. *Tail-Based Sampling*

Exportar 100% dos *traces* detalhados de um agente em alta escala gera custos proibitivos de rede e armazenamento. A escolha da estratégia de amostragem determina se falhas raras permanecem visíveis:

* ***Head-Based Sampling* (Amostragem na Cabeça):** a decisão de manter ou descartar o *trace* é tomada deterministicamente no início do *root span* (por exemplo, reter $5\%$ aleatórios das execuções). Embora tenha custo computacional mínimo e dispense estado no coletor, sofre de uma falha estrutural grave em sistemas agênticos: **no momento zero, ainda não sabemos se a execução irá falhar, disparar um guardião de segurança ou entrar em loop de custo**. Assim, $95\%$ dos incidentes raros mais valiosos são silenciosamente descartados.
* ***Tail-Based Sampling* (Amostragem na Cauda):** o *OpenTelemetry Collector* mantém os *spans* de cada `trace_id` em um *buffer* temporário em memória até a conclusão da execução (exigindo roteamento consistente por `trace_id` quando há múltiplas réplicas de coletores). Somente após o fechamento da árvore causal, políticas declarativas decidem a retenção:
    * **Retenção integral (100%):** qualquer *trace* com `status == ERROR`, disparo de `callback.guard`, latência de caminho crítico $L_{\text{e2e}} > \tau_L$, custo $C_{\text{run}} > \tau_C$ ou execução acima de $k$ turnos.
    * **Subamostragem estatística (ex.: 1%–5%):** execuções rotineiras bem-sucedidas dentro dos envelopes nominais de custo e latência, preservando uma linha de base estatística sem explodir a fatura de ingestão.

### 4. Instrumentação Orientada a Aspectos (*Callbacks* e *Plugins*)

Espalhar chamadas manuais de `tracer.start_as_current_span(...)` dentro de cada função de ferramenta ou acoplar metadados de telemetria aos *prompts* viola a separação de interesses, polui o código de domínio e produz instrumentação inconsistente quando novas ferramentas são adicionadas.

A arquitetura limpa trata a observabilidade como um **interesse transversal (*cross-cutting concern*) orientado a aspectos**, acoplado diretamente aos ganchos de ciclo de vida do *runtime*:

* **Interceptação por *Callbacks* e *Plugins*:** em *runtimes* como o Google ADK, classes derivadas de `BasePlugin` registradas no `Runner` (ou *callbacks* dedicados de agente) interceptam uniformemente todas as transições críticas (`before_model_callback`, `after_model_callback`, `before_tool_callback`, `after_tool_callback`) em todos os agentes e subagentes da árvore sem alterar uma única linha da lógica de negócio das ferramentas.
* **Composição ortogonal de telemetria e proteção:** o mesmo ponto de interceptação que abre e fecha o *span* `llm.call` ou `tool.execute`, anexa contagem de tokens e aplica redação na saída também executa barreiras determinísticas (`callback.guard`), registrando no próprio *span* quando uma invocação foi bloqueada por orçamento ou validação antes mesmo de consumir inferência.

### 5. Invariantes Operacionais de Observabilidade em Produção

1. **Todo fluxo agêntico propaga um `trace_id` ponta a ponta:** requisições externas, laços internos, ferramentas locais, chamadas a servidores MCP e subagentes distribuídos compartilham contexto causal via *W3C Trace Context*.
2. **Identificadores dinâmicos vivem em *spans*, nunca em rótulos de métricas:** chaves de cardinalidade ilimitada (`user_id`, `session_id`, `tool.call.id`) são estritamente proibidas em métricas de séries temporais.
3. **Nenhum corpo de mensagem não-saneado cruza o perímetro sem necessidade explícita:** a captura bruta de conteúdo permanece desligada por padrão em produção e toda telemetria passa por redação na fronteira do exportador.
4. **Amostragem *tail-based* protege a taxa de sinal sobre ruído:** erros, bloqueios de guardiões e anomalias de latência ou custo são retidos em 100%, enquanto o caminho feliz nominal sofre subamostragem controlada.

---

## Referências e Leituras Recomendadas

### Fundamentos de Sistemas Distribuídos, Observabilidade e Padrões Abertos

* **SIGELMAN, Benjamin H. et al.** *Dapper, a Large-Scale Distributed Systems Tracing Infrastructure*. Google Technical Report dapper-2010-1, abr. 2010. *(Formulação fundacional de traces distribuídos, árvores de spans, propagação de contexto e controle de overhead em produção).*
* **MAJORS, Charity; FONG-JONES, Liz; MIRANDA, George.** *Observability Engineering: Achieving Production Excellence*. Sebastopol: O'Reilly Media, 2022. *(Distinção formal entre monitoring e observability, debugging de unknown-unknowns, alta cardinalidade e amostragem orientada a eventos).*
* **BEYER, Betsy et al.** *Site Reliability Engineering: How Google Runs Production Systems*. Sebastopol: O'Reilly Media, 2016. *(Definição dos Quatro Sinais de Ouro e fundamentos de monitoramento baseado em sintomas vs. causas).*
* **OPENTELEMETRY.** *Semantic Conventions for Generative AI Systems (GenAI)* & *W3C Trace Context Specification*. Disponível em: [https://opentelemetry.io/docs/](https://opentelemetry.io/docs/). *(Especificação vendor-neutral para spans `invoke_agent`, `execute_tool`, atributos `gen_ai.*` e propagação `traceparent`).*

### Documentação Arquitetural de Referência (Google ADK)

* **GOOGLE.** *Agent Development Kit (ADK) Documentation — Observability (Logging, Metrics & Traces) & Plugins*. Disponível em: [https://google.github.io/adk-docs/](https://google.github.io/adk-docs/). *(Integração nativa com OpenTelemetry, exportação OTLP e instrumentação transversal via `BasePlugin` e callbacks de modelo/ferramenta).*

### Pergaminhos Relacionados

* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](../ai-agents/agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação*. Densho, 2026. Disponível em: [Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](../ai-agents/llm-eval-harnesses-and-meta-evaluation.md).
* **CARVALHO, Caio.** *Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis*. Densho, 2026. Disponível em: [Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](../ai-agents/zero-trust-agent-triage-and-boundaries.md).
* **CARVALHO, Caio.** *Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching*. Densho, 2026. Disponível em: [Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching](context-engineering-and-virtual-memory.md).
* **CARVALHO, Caio.** *Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound*. Densho, 2026. Disponível em: [Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound](../software-engineering/modern-python-concurrency.md).
