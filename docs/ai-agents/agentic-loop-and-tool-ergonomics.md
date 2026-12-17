---
title: Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)
description: Estrutura matemática do loop de execução agêntica, controle de estado, critérios determinísticos de parada e design de interfaces agente-computador para eliminar alucinações em tools.
status: mastered
tags:
  - ai-agents
  - agentic-loop
  - aci
  - tool-use
  - architecture
  - state-machines
---

# Anatomia Formal do *Agentic Loop* e Ergonomia de Ferramentas (ACI)

> *"Um agente não é uma abstração mágica: é um laço de controle discreto sobre um modelo estatístico sem estado e ferramentas determinísticas com contratos rígidos."*

A adoção prematura de *frameworks* de orquestração frequentemente oculta a mecânica real de execução de um agente atrás de camadas de herança e chamadas implícitas. Quando ocorre uma falha em produção — um laço infinito consumindo orçamento de tokens ou uma ferramenta invocada com parâmetros inventados —, a equipe não consegue diagnosticar se a causa raiz reside no modelo, na montagem do histórico ou no contrato da ferramenta.

Este pergaminho formaliza a anatomia matemática do **Agentic Loop**, especifica os invariantes determinísticos de controle de estado e parada, e estabelece os princípios de **Agent-Computer Interface (ACI)** necessários para eliminar alucinações na fronteira de ferramentas.

---

## Parte I — Anatomia Formal do *Agentic Loop*

### 1. Inferência em Turno Único vs. Sistema de Transição em Tempo Discreto

Em uma chamada convencional de *Large Language Model* (*Single-Turn Inference*), o modelo atua como uma função pura parametrizada pelos pesos $\theta$:

$$y = f_\theta(x)$$

Não há realimentação do ambiente nem modificação de estado após a geração de $y$. Em contraste, um **Agentic Loop** transforma o modelo sem estado em uma política de decisão $\pi_\theta$ acoplada a um sistema de transição em tempo discreto:

$$s_{t+1} = \delta(s_t, a_t, o_t)$$

Onde:
* **$s_t$** representa o estado acumulado da execução no passo $t$ (instruções de sistema, histórico delimitado de mensagens e registros estruturados de chamadas anteriores).
* **$a_t \sim \pi_\theta(s_t)$** é a ação emitida pelo modelo no passo $t$: ou uma resposta terminal em linguagem natural, ou um conjunto explícito de invocações estruturadas de ferramentas (*tool calls*).
* **$o_t = \mathcal{E}(a_t)$** é a observação determinística retornada pelo ambiente de execução após validar, autorizar e executar $a_t$.
* **$\delta$** é a função de transição de estado determinística que anexa $(a_t, o_t)$ a $s_t$, produzindo $s_{t+1}$.

Esse ciclo formaliza o padrão **ReAct** (*Reason + Act*, Yao et al., 2023): cada passo intercala síntese cognitiva sobre o estado atual com atuação verificável no ambiente externo em cinco fases explícitas: **Montagem de Contexto $\rightarrow$ Inferência de Política ($\pi_\theta$) $\rightarrow$ Despacho Determinístico $\rightarrow$ Anexação de Observação $\rightarrow$ Verificação de Parada**.

### 2. Transparência Arquitetural sem Abstrações Opacas

Implementar o laço explicitamente — em vez de delegar o controle a abstrações opacas — expõe a arquitetura real do sistema: um agente é um `while` delimitado operando sobre uma lista mutável e finita de mensagens (`state`), isolado de provedores e efeitos colaterais via **Arquitetura Hexagonal (*Ports & Adapters*)**:

* **Porta de Inferência (`LLMClient`):** encapsula o provedor estatístico, retornando texto ou `tool_calls` tipados.
* **Registro e Despacho (`ToolRegistry`):** gera esquemas JSON estritos a partir de contratos tipados (Pydantic), valida argumentos antes da execução e captura falhas sem interromper o laço.
* **Portão de Aprovação (`ApprovalHandler`):** intercepta ações mutáveis de alto impacto para aprovação humana (*Human-in-the-Loop*) antes do despacho ao domínio.
* **Núcleo de Domínio Determinístico:** cálculos numéricos, limiares de decisão e regras de negócio residem em funções puras locais — nunca delegados à aritmética probabilística do LLM.

### Topologia do Ciclo Fechado de Execução

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    A["1. Montagem de Contexto (State s_t)"] --> B{"t <= T_max e Orçamento OK?"}
    B -->|"Estouro de Limite"| Z["Encerramento Determinístico (MAX_STEPS / Budget Gate)"]
    B -->|"Dentro do Orçamento"| C["2. Inferência de Política (LLMClient / pi_theta)"]
    C --> D{"tool_calls presentes?"}
    D -->|"Não (tool_calls == [])"| E["Parada Natural: Resposta Final ao Usuário"]
    D -->|"Sim"| F["3. Detector de Ciclos & Validação Pydantic (ToolRegistry)"]
    F -->|"Ciclo Degenerado"| Z
    F -->|"Ação Mutável"| G{"Portão HITL (ApprovalHandler)"}
    G -->|"Negado"| H["Observação REJECTED_BY_OPERATOR"]
    G -->|"Aprovado"| I["4. Despacho Determinístico da Tool"]
    F -->|"Leitura / Cálculo Puro"| I
    I --> J["5. Compressão de Observação (o_t) & Transição s_{t+1}"]
    H --> J
    J --> A
```

---

## Parte II — Controle de Estado, Orçamentos e Critérios de Parada

### 1. Invariantes Obrigatórios de Término

Um laço agêntico sem invariantes explícitos de parada transforma qualquer ambiguidade do ambiente em consumo ilimitado de tokens (*Denial of Wallet*). Todo *harness* de produção deve impor três condições de término complementares:

1. **Parada Natural (*Goal Completion*):** o modelo conclui que as observações acumuladas em $s_t$ são suficientes e emite uma resposta textual sem `tool_calls` (`tool_calls == []`).
2. **Orçamentos Rígidos de Recursos (*Hard Resource Budgets*):** tetos inegociáveis avaliados de forma determinística antes de cada iteração:
    * Limite de passos ($t \le T_{\max}$, ex.: `max_steps`).
    * Teto cumulativo de tokens de entrada e saída por execução.
    * *Timeouts* de tempo de relógio (*wall-clock*) tanto para chamadas ao LLM quanto para execução individual de ferramentas.
3. **Detecção de Ciclos Degenerados (*Degenerate Cycle Detection*):** monitoramento determinístico de assinaturas de chamada `(tool_name, normalized_args)` repetidas em sequência ou de $k$ observações consecutivas de erro sem alteração de estado. Ao detectar estagnação, o *circuit breaker* aborta o laço e escala o diagnóstico em vez de insistir em novas iterações.

### 2. Compressão de Observações e Higiene de Histórico

Como $s_t$ cresce monotonicamente a cada turno, anexar retornos brutos extensos de APIs, *logs* ou bancos de dados acelera a degradação de atenção (*context rot*). A higiene de $s_t$ exige:

* **Projeção e truncamento na fronteira da ferramenta:** retornar apenas os campos pertinentes à decisão, com paginação explícita e indicação do total omitido.
* **Isolamento de metadados de auditoria:** eventos detalhados de telemetria (`TraceEvent`) pertencem ao armazenamento persistente de auditoria (como SQLite), não ao histórico de mensagens enviado de volta ao contexto ativo do modelo.

---

## Parte III — *Agent-Computer Interface* (ACI) e Ergonomia de Ferramentas

### 1. Da Interação Humano-Computador à Interface Agente-Computador

Conforme formulado pela Anthropic (2024), o desenho de **Agent-Computer Interface (ACI)** ocupa em sistemas agênticos o mesmo papel que a engenharia de usabilidade (*Human-Computer Interaction* — HCI) ocupa em interfaces para usuários humanos. Se uma interface humana confusa gera erros operacionais, uma ferramenta com contrato ambíguo induz o modelo estatístico a fabricar argumentos ou alucinar conclusões.

Esse princípio sintetiza-se em um axioma prático de engenharia:

> **"Quando o modelo inventa parâmetros ou fabrica respostas após uma chamada de tool, o defeito geralmente está na ergonomia da tool, não no prompt."**

Melhorar o esquema, a semântica dos nomes e as mensagens de retorno de uma ferramenta costuma eliminar classes inteiras de alucinações com muito mais confiabilidade do que acrescentar advertências em linguagem natural ao *system prompt*.

### 2. Quadro Comparativo de Ergonomia ACI

| Dimensão ACI | Má Ergonomia (Induz Alucinação) | Design ACI de Alto Sinal (Impõe Determinismo) |
| :--- | :--- | :--- |
| **Esquemas de parâmetros** | Strings livres sem restrição (`filter: str`, `date: str`) que aceitam formatos ambíguos. | Tipos estritos com `Enum`, `Literal` e validadores Pydantic (`YYYY-MM-DD`), com descrições e exemplos canônicos por campo. |
| **Retornos vazios ou ambíguos** | Retornar `None`, `""` ou `[]` silenciosamente, levando o modelo a supor falha de rede ou preencher lacunas. | Retornar estado estruturado explícito: `"NO_RECORDS_FOUND_FOR_CRITERIA"` acompanhado dos filtros aplicados e próximos passos válidos. |
| **Tratamento de erros** | Propagar *stack traces* brutos de Python ou mensagens genéricas `"400 Bad Request"`. | Emitir mensagens autocorretivas (*actionable errors*) indicando exatamente qual campo falhou e quais valores válidos são aceitos. |
| **Granularidade da capacidade** | *God Tools* com dezenas de parâmetros opcionais mutuamente exclusivos (`manage_everything(action, ...)`). | Ferramentas atômicas de responsabilidade única, com pré-condições claras e acoplamento mínimo. |
| **Filtragem e paginação** | Retornar milhares de registros para o LLM "filtrar no contexto". | Filtragem, ordenação e limites determinísticos na própria ferramenta, expondo parâmetros explícitos de página/cursor. |

---

## Parte IV — Antipadrões de Execução Agêntica e Regras de Disciplina

### 1. Antipadrões Recorrentes

* **Mágica Opaca de *Framework* (*Opaque Framework Magic*):** ocultar a montagem do histórico $s_t$, os *retries* e a política de parada atrás de abstrações profundas. Quando o agente degrada, a equipe não consegue inspecionar exatamente quais tokens entraram no modelo em cada passo $t$.
* **Falha Silenciosa de Ferramenta (*Silent Tool Failure*):** capturar exceções dentro de uma ferramenta e devolver `""` ou sucesso parcial sem sinalizar erro. Sem uma observação de erro explícita, o modelo interpreta o silêncio como ausência de dados ou completa a lacuna por inferência probabilística.
* **Remendo de *Prompt* (*Prompt Patching*):** acumular instruções defensivas extensas no *system prompt* (*"NUNCA passe datas relativas como 'ontem' para a tool X"*) em vez de corrigir a assinatura da ferramenta com validação tipada e erro autocorretivo.

### 2. Invariantes Operacionais de Produção

1. **Validação estrita na fronteira da ferramenta:** todo argumento emitido por $\pi_\theta$ é validado por esquema determinístico antes de tocar I/O; falhas de validação retornam ao modelo como observação $o_t$ autocorretiva sem abortar o processo.
2. **Idempotência nas leituras e portão explícito nas mutações:** ferramentas de consulta e cálculo são puras e idempotentes; ferramentas que modificam estado externo exigem mediação explícita de aprovação (HITL) ou isolamento transacional.
3. **Telemetria estruturada por passo:** cada transição do ciclo emite eventos tipados (`LLM_REQUEST`, `LLM_TOOL_CALL`, `TOOL_EXECUTED`, `TOOL_ERROR`, `TOOL_APPROVAL_DENIED`, `MAX_STEPS_EXCEEDED`), permitindo reproduzir o caminho exato da execução em testes determinísticos com clientes simulados (*scripted LLM doubles*).

---

## Referências e Leituras Recomendadas

### Teoria de Agentes, ReAct e Uso de Ferramentas

* **YAO, Shunyu et al.** *ReAct: Synergizing Reasoning and Acting in Language Models*. International Conference on Learning Representations (ICLR), 2023. *(Formulação original do ciclo intercalado de raciocínio e atuação sobre ambientes externos).*
* **SCHICK, Timo et al.** *Toolformer: Language Models Can Teach Themselves to Use Tools*. Advances in Neural Information Processing Systems (NeurIPS), 2023. *(Aprendizado e invocação estruturada de APIs externas por modelos de linguagem).*
* **ANTHROPIC.** *Building Effective Agents (Agent-Computer Interface Design)*. Anthropic Engineering, dez. 2024. Disponível em: [https://www.anthropic.com/engineering/building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents). *(Fundamentos de design de ACI e preferências por loops simples e explícitos sobre abstrações opacas).*
* **RUSSELL, Stuart; NORVIG, Peter.** *Artificial Intelligence: A Modern Approach*. 4. ed. Hoboken: Pearson, 2020. *(Fundamentos formais de agentes baseados em utilidade, estados e ambientes parcialmente observáveis).*

### Implementação de Referência e Pergaminhos Relacionados

* **CARVALHO, Caio.** *karasu-scout: Agronomic Decision-Support AI Agent Built Around an Explicit, Framework-Free Agentic Loop*. Disponível em: [https://github.com/carvalhocaio/karasu-scout](https://github.com/carvalhocaio/karasu-scout).
* **CARVALHO, Caio.** *Modernização de Legados com IA — Escala de Segurança L0 a L4 e Skills Híbridas*. Densho, 2026. Disponível em: [Modernização de Legados com IA](legacy-modernization-with-ai.md).
* **CARVALHO, Caio.** *Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis*. Densho, 2026. Disponível em: [Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](zero-trust-agent-triage-and-boundaries.md).
* **CARVALHO, Caio.** *Memória Arquitetural Local-First, Indexação Lexical e MCP*. Densho, 2026. Disponível em: [Memória Arquitetural Local-First, Indexação Lexical e MCP](../architecture/local-first-architectural-memory-mcp.md).
* **CARVALHO, Caio.** *Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação*. Densho, 2026. Disponível em: [Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](llm-eval-harnesses-and-meta-evaluation.md).
* **CARVALHO, Caio.** *Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching*. Densho, 2026. Disponível em: [Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching](../architecture/context-engineering-and-virtual-memory.md).
* **CARVALHO, Caio.** *Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound*. Densho, 2026. Disponível em: [Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound](../software-engineering/modern-python-concurrency.md).
* **CARVALHO, Caio.** *Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK*. Densho, 2026. Disponível em: [Estado de Agentes como Projeção de Eventos no Google ADK](agent-state-as-event-projection-adk.md).
* **CARVALHO, Caio.** *Observabilidade e Tracing Semântico em Sistemas Agênticos*. Densho, 2026. Disponível em: [Observabilidade e Tracing Semântico em Sistemas Agênticos](../architecture/semantic-tracing-and-agent-observability.md).
