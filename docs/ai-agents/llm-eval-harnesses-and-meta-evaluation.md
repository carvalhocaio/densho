---
title: Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação
description: Substituindo o vibe check por harnesses determinísticos de avaliação, isolamento de raciocínio sem tools, taxonomia de asserções e calibração contra viés de LLM-as-a-Judge.
status: mastered
tags:
  - ai-agents
  - evals
  - testing
  - google-adk
  - llm-as-a-judge
  - architecture
---

# Engenharia de Avaliação de LLMs, *Eval Harnesses* e Meta-Avaliação

> *"Um sistema estocástico sem uma régua determinística de regressão não evolui: apenas deriva entre acasos favoráveis."*

Quando uma equipe altera três linhas no *system prompt* de um agente e testa manualmente três perguntas conhecidas — prática informalmente chamada de ***vibe check*** —, ela avalia apenas uma amostra microscópica do caminho feliz. Em modelos probabilísticos, melhorias locais frequentemente introduzem regressões silenciosas em casos de borda, instruções de segurança ou formatos estruturados de saída.

Este pergaminho estabelece os fundamentos de **engenharia de avaliação (*evals*)** como infraestrutura determinística de entrega contínua: formaliza métricas de confiabilidade estocástica (`pass@k` e `pass^k`), estrutura a hierarquia de oráculos de avaliação (*graders*), demonstra o isolamento de raciocínio puro frente à execução com ferramentas e define o protocolo de **meta-avaliação** para calibrar juízes baseados em LLM contra vieses sistemáticos.

---

## Parte I — O Fim do *Vibe Check* e a Epistemologia da Avaliação Estocástica

### 1. Testes Unitários Clássicos vs. Avaliações Comportamentais Probabilísticas

Na engenharia de software determinística, um teste unitário verifica uma relação funcional invariante:

$$\forall x \in \mathcal{D}, \quad f(x) = y$$

Se $f$ passa uma vez para a entrada $x$ sob código imutável, passará infinitas vezes. Em agentes baseados em *Large Language Models* (LLMs), a saída decorre de amostragem condicional $y \sim P_\theta(\cdot \mid x)$ e da interação sequencial com um ambiente dinâmico. Uma única execução bem-sucedida não comprova confiabilidade operacional.

Para capturar tanto **capacidade exploratória** quanto **consistência de produção**, a avaliação moderna distingue duas métricas formais sobre $n$ execuções independentes da mesma tarefa com $c$ sucessos observados (Yao et al., 2024):

$$\text{pass@}k = 1 - \frac{\binom{n - c}{k}}{\binom{n}{k}} \qquad \text{vs.} \qquad \text{pass}^k = \frac{\binom{c}{k}}{\binom{n}{k}}$$

Para uma probabilidade empírica de sucesso por tentativa $p$, as expressões aproximam-se de:

$$\text{pass@}k \approx 1 - (1 - p)^k \qquad \text{e} \qquad \text{pass}^k \approx p^k$$

* **`pass@k` (Capacidade):** mede a probabilidade de o agente acertar **pelo menos uma vez** em $k$ tentativas. Cresce com $k$ e é adequada para tarefas de geração de código com verificação posterior (onde basta uma solução válida).
* **`pass^k` (Consistência):** mede a probabilidade de **todas as $k$ execuções consecutivas** terem sucesso. Cai exponencialmente quando $p < 1$: um agente com $p = 0{,}85$ atinge $\text{pass}^5 \approx 0{,}44$, expondo que mais da metade das sessões de cinco interações falhará em produção.

### 2. Anatomia de um *Eval Harness* como Portão de CI/CD

Um **Eval Harness** substitui inspeções manuais ad-hoc por um portão automatizado de regressão (*release gate*) dividido em três componentes ortogonais:

1. **Dataset de Ouro (*Golden Cases*):** conjunto versionado de entradas representativas, casos adversariais, respostas ou fatos esperados e severidade por critério (`blocker` vs. `non_blocker`).
2. **Executor Isolado (*Runner* & Telemetria):** orquestra o agente sob teste — suportando execução ao vivo e modo *replay* determinístico sobre *snapshots* gravados para testes de CI com custo zero — e captura resposta final, latência, consumo de tokens e trajetória de ferramentas.
3. **Oráculos de Pontuação (*Graders*):** avaliam o artefato produzido e emitem um veredito pareado comparando `baseline` contra `candidate` (`PASS` quando zero regressões bloqueadoras novas ocorrem; `FAIL` em regressão bloqueadora; `REVIEW` quando citações não verificadas ou ambiguidades exigem triagem humana).

---

## Parte II — Hierarquia de Oráculos de Avaliação (*Graders*)

Todo critério de avaliação deve ser roteado para o oráculo mais barato e determinístico capaz de verificá-lo, reservando inferência por LLM apenas para dimensões semânticas irredutíveis a código:

| Camada | Tipo de Oráculo | Mecanismo de Verificação | Aplicação Típica |
| :--- | :--- | :--- | :--- |
| **1. Base Determinística** | `deterministic` (Código) | *Exact match*, *regex*, validação JSON Schema / Pydantic, verificação de trajetória (`IN_ORDER` / `EXACT`) e tetos de tokens/latência. | Avisos obrigatórios, termos proibidos, orçamentos de concisão, aderência a esquemas e bloqueio de chamadas indevidas de ferramentas. |
| **2. Recuperação e *Grounding*** | `grounding` / Híbrido | *Precision/recall* de trechos recuperados e verificação determinística de *substrings* para confirmar que citações e números existem literalmente nas observações das *tools*. | Detecção de citações fabricadas (*hallucinated citations*) e checagem sentença a sentença contra respostas de ferramentas (`hallucinations_v1`). |
| **3. Juiz Baseado em Modelo** | `reference_judge` / `rubric_judge` | LLM juiz com temperatura próxima de zero, rubrica ancorada em escala explícita e esquema exigindo extração de evidências antes da nota. | Fidelidade técnica a protocolos de domínio e clareza operacional para sínteses abertas em linguagem natural. |

No padrão de **evidência ancorada (*evidence grounding*)**, o juiz deve extrair citações literais da resposta avaliada ou do contexto de referência antes de atribuir pontuação. Se a verificação determinística de *substring* detectar uma citação inexistente, o veredito é rebaixado automaticamente para `REVIEW`, impedindo que o próprio juiz alucine justificativas.

### Topologia do Pipeline de *Eval Harness*

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    A["Golden Dataset (Casos Normais + Adversariais)"] --> B["Isolated Agent Runner (Live ou Replay Determinístico)"]
    B --> C["Captura de Trajetória, Resposta e Telemetria"]
    C --> D["1. Deterministic Graders Gate (Schema, Regex, Trajetória, Orçamento)"]
    D -->|"Falha Bloqueadora Determinística"| F["CI Regression Report (FAIL)"]
    D -->|"Aprovado na Base"| E["2. Calibrated Judge Grader + Verificação Literal de Evidências"]
    E -->|"Citação Não Verificada / Ambiguidade"| G["Escalonamento Humano (REVIEW)"]
    E -->|"Baseline vs. Candidate Pareado"| F
```

---

## Parte III — Isolamento de Variáveis: Avaliando Raciocínio Puro vs. Execução com *Tools*

### 1. O Problema da Confusão de Modos de Falha

Avaliar exclusivamente um agente completo conectado a ferramentas reais acopla duas fontes distintas de erro em um único sinal opaco:

* **Falha de Ferramenta ou Ambiente:** *timeouts* de rede, paginação truncada, retornos ruidosos ou má ergonomia de interface agente-computador (ACI).
* **Falha de Política ou Raciocínio Puro:** violação da hierarquia de instruções, falha em recusar tópicos fora de escopo, vazamento de *system prompt* ou invenção de fatos fora do contexto fornecido.

Quando um caso falha na ponta, torna-se impossível determinar se o problema reside na ferramenta ou na política de raciocínio do modelo sem isolar variáveis.

### 2. Estratégia de Isolamento sem Ferramentas (*Tool-Free Isolation*)

Seguindo o princípio experimental de isolamento de variáveis, o ciclo disciplinado de desenvolvimento valida primeiro o núcleo cognitivo — por exemplo, um `LlmAgent` no Google ADK desprovido de ferramentas externas com efeitos colaterais (como no padrão do módulo `adk-00-hello-trench`) — contra um estado sintético controlado e casos adversariais, antes de introduzir ferramentas tipadas (como no módulo `adk-01-pit-wall`).

Nessa etapa isolada, um erro crítico de design é misturar conhecimento factual e comportamento na mesma rubrica:

* **Verificação factual:** pertence a respostas de referência por caso (`final_response_match`), pois um juiz de rubrica sem acesso a ferramentas ou *grounding* não possui evidência externa para decidir se uma afirmação histórica ou de domínio é verdadeira.
* **Verificação comportamental:** pertence a rubricas globais invariantes (escopo, integridade de papel, proteção de instruções, idioma e honestidade epistêmica sobre lacunas).

Quando ferramentas entram em cena, a verificação factual migra naturalmente para oráculos ancorados nas respostas observadas das ferramentas (`hallucinations_v1` + trajetória `IN_ORDER` ou `EXACT`).

### 3. Conexão com a Ilusão do Oráculo Fraco

Assim como demonstrado na teoria de [Qualidade de Oráculos de Teste, AST e Mutation Testing](../software-engineering/test-oracle-quality-and-mutation-testing.md), uma suíte de *evals* que obtém 100% de aprovação sobre vinte perguntas triviais reproduz exatamente a **ilusão do oráculo fraco** de uma suíte com 98% de cobertura de linhas sem *mutation testing*. Sem casos adversariais, verificação de trajetória negativa (confirmar que nenhuma ferramenta foi chamada em consultas fora de escopo) e validação rigorosa de oráculo, o *score* de avaliação torna-se teatro de verificação.

---

## Parte IV — Meta-Avaliação: Quando o *Eval* Reprova o *Eval*

### 1. Vieses Sistemáticos em *LLM-as-a-Judge*

Utilizar um modelo de linguagem como avaliador introduz distorções psicométricas documentadas empiricamente por Zheng et al. (2023):

* **Viés de Verbosidade (*Verbosity Bias*):** juízes tendem a atribuir pontuações mais altas a respostas longas, prolixas e formalmente ornamentadas, penalizando respostas concisas e cirurgicamente corretas.
* **Autopreferência (*Self-Preference / Family Bias*):** um modelo avaliador tende a favorecer saídas geradas por si mesmo ou pela mesma família arquitetural (mitigado utilizando um modelo distinto e mais capaz como juiz).
* **Viés de Posição (*Position Bias*):** em comparações pareadas (*A vs. B*), o juiz exibe preferência sistemática pela primeira ou segunda posição apresentada (mitigado por permutação dupla dos candidatos).
* **Deriva de Rubrica e Falsos Negativos (*Rubric Drift*):** rubricas mal especificadas ou respostas de referência desatualizadas reprovam um agente que respondeu corretamente — o cenário clássico em que **o *eval* reprova o *eval***.

### 2. Calibração Quantitativa e Ciclo Contínuo de Manutenção

Conforme formalizado por Shankar et al. (2024), validadores baseados em LLM devem ser periodicamente auditados contra um **conjunto de calibração (*calibration set*)** rotulado por especialistas humanos. A concordância além do acaso entre o veredito binário do juiz e o rótulo humano ouro é medida pelo coeficiente **Kappa de Cohen ($\kappa$)**:

$$\kappa = \frac{p_o - p_e}{1 - p_e}$$

Onde $p_o$ é a proporção observada de concordância entre juiz e humano, e $p_e$ é a probabilidade esperada de concordância aleatória dadas as distribuições marginais da matriz de confusão ($TP, FP, TN, FN$). Em conjunto com $\text{TPR}$ (*True Positive Rate*) e $\text{TNR}$ (*True Negative Rate*) do próprio juiz, define-se um limiar mínimo de aceitação (por exemplo, $\kappa \ge 0{,}75$) antes de confiar no juiz como portão automático de CI.

#### Regras Operacionais para Datasets Vivos

1. **Todo bug de produção vira caso permanente de regressão:** cada falha observada em campo ou erro de ferramenta é cristalizado no *Golden Dataset* antes da correção do *prompt* ou código.
2. **Tratar *datasets* e referências como código de produção:** respostas de referência desatualizadas corrompem o sinal do *harness*; devem passar por revisão de pares e controle de versão.
3. **Comparações pareadas e repetibilidade:** mudanças de modelo, temperatura ou *prompt* devem ser promovidas somente após comparação pareada contra o *baseline* sobre o mesmo *dataset* congelado, separando ruído estocástico de ganho real.

---

## Referências e Leituras Recomendadas

### Avaliação de Agentes, *LLM-as-a-Judge* e Meta-Avaliação

* **ZHENG, Lianmin et al.** *Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena*. Advances in Neural Information Processing Systems (NeurIPS), 2023. *(Formalização empírica de viés de posição, verbosidade e autopreferência em juízes LLM).*
* **YAO, Shunyu et al.** *$\tau$-bench: A Benchmark for Tool-Agent-User Interaction in Real-World Domains*. arXiv:2406.12045, 2024. *(Definição formal da métrica de consistência $\text{pass}^k$ em agentes com ferramentas).*
* **SHANKAR, Shreya et al.** *Who Validates the Validators? Aligning LLM-Assisted Evaluation of LLM Outputs with Human Preferences*. Proceedings of the 37th Annual ACM Symposium on User Interface Software and Technology (UIST), 2024. *(Fundamentos de meta-avaliação, conjuntos de calibração e alinhamento de rubricas).*
* **ANTHROPIC.** *Demystifying Evals for AI Agents*. Anthropic Engineering, 2025. *(Guia arquitetural de graders determinísticos, trajetórias e ciclos contínuos de avaliação).*

### Implementações de Referência e Pergaminhos Relacionados

* **CARVALHO, Caio.** *karasu-eval: Framework-Agnostic LLM Evaluation Harness and Deterministic CI Release Gate*. Disponível em: [https://github.com/carvalhocaio/karasu-eval](https://github.com/carvalhocaio/karasu-eval).
* **CARVALHO, Caio.** *adk-00-hello-trench: Tool-Free Google ADK LlmAgent & Behavioral Eval Suite*. Disponível em: [https://github.com/carvalhocaio/adk-00-hello-trench](https://github.com/carvalhocaio/adk-00-hello-trench).
* **CARVALHO, Caio.** *adk-01-pit-wall: Google ADK Agent with Typed Async Function Tools & Trajectory Evals*. Disponível em: [https://github.com/carvalhocaio/adk-01-pit-wall](https://github.com/carvalhocaio/adk-01-pit-wall).
* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis*. Densho, 2026. Disponível em: [Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](zero-trust-agent-triage-and-boundaries.md).
* **CARVALHO, Caio.** *Modernização de Legados com IA — Escala de Segurança L0 a L4 e Skills Híbridas*. Densho, 2026. Disponível em: [Modernização de Legados com IA](legacy-modernization-with-ai.md).
* **CARVALHO, Caio.** *Qualidade de Oráculos de Teste, AST e Mutation Testing*. Densho, 2026. Disponível em: [Qualidade de Oráculos de Teste, AST e Mutation Testing](../software-engineering/test-oracle-quality-and-mutation-testing.md).
* **CARVALHO, Caio.** *Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK*. Densho, 2026. Disponível em: [Estado de Agentes como Projeção de Eventos no Google ADK](agent-state-as-event-projection-adk.md).
* **CARVALHO, Caio.** *Observabilidade e Tracing Semântico em Sistemas Agênticos*. Densho, 2026. Disponível em: [Observabilidade e Tracing Semântico em Sistemas Agênticos](../architecture/semantic-tracing-and-agent-observability.md).
