---
title: "Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK"
description: "O evento como fonte da verdade e o state como projeção, a semântica de deltas do ADK, mutação in-place, lost update entre sessões, concorrência dentro do turno e o vazamento de estado em avaliações repetidas."
status: refined
tags:
  - ai-agents
  - google-adk
  - state-management
  - event-sourcing
  - concurrency
  - evals
---

# Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK

> *"O estado que o agente lê é só uma fotografia do log. Quando a fotografia e o log discordam, quem está certo é o log, e o sistema só é confiável se souber reconstruir a fotografia a partir dele."*

Um agente com memória entre conversas precisa guardar fatos que o modelo não pode reinventar: a carteira de ações de um usuário, o saldo de um orçamento, o estado de uma reserva. A primeira intuição é tratar o `State` do *runtime* como um dicionário persistente: ler, alterar e seguir em frente. Essa intuição funciona em demonstrações e falha em quatro lugares previsíveis: na fronteira entre a escrita e o *delta*, entre turnos concorrentes, entre chamadas paralelas de ferramentas e entre os formatos de serialização.

Este pergaminho formaliza o estado de um agente como **projeção de um log de eventos**, descreve a semântica de *deltas* e escopos do **Google Agent Development Kit (ADK)** para Python, e documenta cada modo de falha com o comportamento medido na versão 2.16. O estudo de caso é o **Portfolio Desk**, um agente que registra operações na B3 e mantém a carteira a preço médio entre sessões, com o comportamento do *framework* fixado em testes de caracterização.

---

## Parte I — Estado como Projeção de um Log de Eventos

### 1. *Snapshot* vs. Log: Duas Representações do Mesmo Fato

Todo sistema com estado escolhe, explícita ou implicitamente, entre duas representações:

* **Log de eventos (*event log*):** a sequência imutável e ordenada de tudo o que aconteceu, $E = \langle e_1, e_2, \ldots, e_n \rangle$. É a representação completa: dela se deriva qualquer outra.
* ***Snapshot*:** o resultado materializado de aplicar o log a um estado inicial. É a representação conveniente: barata de ler, mas incapaz de explicar como chegou ao valor atual.

Formalmente, o *snapshot* é uma redução (*fold*) do log por uma função de transição $\text{apply}$:

$$S_n = \text{foldl}(\text{apply}, S_0, E) = \text{apply}(\ldots\text{apply}(\text{apply}(S_0, e_1), e_2)\ldots, e_n)$$

Essa é a ideia central de *event sourcing* (Fowler, 2005) e da máxima de Helland (2015): o log é a verdade, e bancos de dados são *caches* de um subconjunto dele. O ponto prático não é escolher uma das duas representações, e sim saber **qual delas manda** quando divergirem.

### 2. O Modelo de Estado do Google ADK

O ADK implementa exatamente essa estrutura, embora a documentação a apresente pela ótica do *snapshot*:

* **`Session.events`** é o log *append-only*. Cada `Event` carrega autoria, conteúdo (mensagens, `function_call`, `function_response`) e um campo `actions.state_delta`.
* **`Session.state`** é o *snapshot*: o resultado de aplicar todos os `state_delta` em ordem.
* **`SessionService.append_event`** é a única operação que avança os dois juntos: anexa o evento e aplica seu *delta* ao armazenamento, separando as chaves por escopo.

Dentro de uma *tool* ou *callback*, `tool_context.state` é um objeto `State(value, delta)`. Escrever uma chave altera o valor em memória **e** registra a chave no *delta*. Esse *delta* vira o `state_delta` do evento que o *runner* emite ao final da chamada. O *snapshot* só é persistido pelo caminho do evento: uma alteração que não chega ao *delta* não existe para o `SessionService`.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart LR
    T["Tool / Callback"] -->|"tool_context.state[k] = v"| ST["State(value, delta)"]
    ST -->|"delta"| EV["Event.actions.state_delta"]
    EV --> AE["SessionService.append_event"]
    AE -->|"sem prefixo"| SS["Estado da sessão"]
    AE -->|"user:"| US["Estado do usuário (todas as sessões)"]
    AE -->|"app:"| AS["Estado da aplicação"]
    AE -->|"temp:"| TM["Só em memória, até o fim da invocação"]
    AE --> LOG["Session.events (log append-only)"]
```

### 3. Escopos como Ciclos de Vida

Os prefixos de chave não são convenção de nomes: cada um define **onde** o valor é armazenado e **por quanto tempo** ele vive. No Portfolio Desk, cada escopo foi atribuído pela pergunta "quem mais precisa ver este valor, e até quando?":

| Chave | Escopo | Ciclo de vida | Conteúdo |
| :--- | :--- | :--- | :--- |
| `user:portfolio` | Todas as sessões do usuário | Até ser sobrescrita | A carteira real: *ticker*, quantidade e custo em centavos |
| `scenario` | A sessão corrente | A sessão | O cenário *what-if*, como lista de operações simuladas |
| `temp:recorded_trades` | A invocação corrente | Um turno | Operações já registradas no turno, para barrar duplicatas |
| `temp:llm_calls` | A invocação corrente | Um turno | Chamadas ao modelo no turno, para o orçamento de chamadas |

O escopo `app:` ficou deliberadamente vazio: o catálogo de setores é dado de referência e mora no código, não no estado.

Pela mecânica do `append_event`, uma chave `temp:` é aplicada ao *snapshot* em memória da invocação **antes** de o *delta* ser podado. Ela é visível para as chamadas seguintes do mesmo turno e nunca chega ao armazenamento.

### 4. O Contrato do Portfolio Desk: `user:portfolio` é Projeção

No Portfolio Desk, cada `record_trade` bem-sucedido deixa no log um evento com a resposta da *tool*, que traz a operação normalizada. A carteira em `user:portfolio` é a projeção dessas respostas, e a função de reconstrução é uma redução literal:

$$P_n = \text{foldl}(\text{apply}, \varnothing, \langle t_1, \ldots, t_n \rangle), \qquad t_i \in \{\text{respostas bem-sucedidas de } \texttt{record\_trade}\}$$

O log é lido nas **respostas**, não nas chamadas. Uma venda acima da posição também deixa uma `function_call` no histórico, mas sua resposta carrega `error` em vez de `result`. Ler as respostas descarta as tentativas que falharam sem casar chamadas e respostas por identificador. Um teste reconstrói a carteira a partir dos eventos de **todas** as sessões do usuário e verifica que $P_n$ coincide com `user:portfolio` em sessões em memória, SQLite e PostgreSQL.

---

## Parte II — Onde o Estado Mente

As quatro falhas desta parte têm a mesma forma: o valor que o agente enxerga diverge do valor que o log registra, e a divergência só aparece fora do turno em que aconteceu.

### 1. Mutação *In-Place*: a Escrita que Não Chega ao *Delta*

`State.__setitem__` grava no valor e no *delta*. `State.__getitem__` devolve uma **referência** ao objeto armazenado. Logo, o código mais natural possível não passa pelo `__setitem__`:

```python
portfolio = tool_context.state["user:portfolio"]
portfolio["positions"].append(position)  # altera o objeto, não atribui a chave
```

O comportamento dessa escrita mudou entre versões do ADK, e só foi descoberto porque um teste de caracterização quebrou na atualização:

| Versão | Valor JSON (`"1.00"`) | Valor não-JSON (`Decimal("1.00")`) |
| :--- | :--- | :--- |
| ADK 2.11 | Visível no turno, perdido no seguinte | Visível no turno, perdido no seguinte |
| ADK 2.16 | Persistido | Visível no turno, perdido no seguinte |

A partir da 2.13, `State` guarda um *snapshot* (`copy.deepcopy`) de todo dicionário ou lista que entrega na leitura. Quando o *delta* é consultado, ele compara o objeto entregue com a cópia. Se o objeto mudou, a escrita aninhada é registrada, **desde que o contêiner seja igual à sua própria forma JSON**. Um `Decimal`, uma tupla ou um `datetime` dentro do contêiner violam essa condição, e a escrita é descartada com um log em nível `DEBUG`.

O modo de falha é pior do que uma exceção. Dentro do turno, o objeto alterado é o mesmo que as outras *tools* leem: um `get_positions` logo depois mostra a posição nova, e o agente **confirma a operação ao usuário**. No turno seguinte, ela não existe mais. O defeito não depende do *backend*: os testes reproduzem o mesmo comportamento em memória, em SQLite e em PostgreSQL. Quem esconde o defeito é a **fronteira da invocação**.

### 2. *Lost Update*: Duas Sessões, um Usuário

O escopo `user:` é compartilhado entre sessões, o que torna possível dois turnos simultâneos do mesmo usuário, como duas abas abertas ou duas réplicas do servidor. Cada invocação carrega o estado no início, a *tool* calcula a carteira nova e grava o **valor inteiro** da chave:

$$\delta_A = \{k \mapsto f(S_0[k])\}, \qquad \delta_B = \{k \mapsto g(S_0[k])\}$$

O `SessionService` mescla os *deltas* de `user:` **chave a chave**, com a última escrita vencendo:

$$S_0 \oplus \delta_A \oplus \delta_B = \{k \mapsto g(S_0[k])\} \neq \{k \mapsto g(f(S_0[k]))\}$$

É a anomalia P4 (*lost update*) da taxonomia de Berenson et al. (1995). O *lock* de linha do PostgreSQL (`SELECT ... FOR UPDATE`) serializa os `append_event`, mas não muda nada: os dois *deltas* já tinham sido calculados sobre a mesma leitura velha. O teste força a intercalação com uma `asyncio.Barrier`, que só libera os dois modelos roteirizados quando ambas as invocações já carregaram o estado. O resultado foi estável em 45 de 45 execuções, nos três *backends*:

| *Backend* | `user:portfolio` | Projeção dos eventos |
| :--- | :--- | :--- |
| Em memória | Uma das duas compras | PETR4, VALE3 |
| SQLite | Só PETR4 | PETR4, VALE3 |
| PostgreSQL | Só VALE3 | PETR4, VALE3 |

O log tem as duas compras, e a projeção $P_n$ as recupera. É aqui que a decisão de tratar o evento como fonte da verdade se paga.

A correção não está no ADK. A API de estado não oferece transação nem controle de versão para chaves `user:`. Compras comutam sobre o custo, então gravar uma chave por operação (`user:trade:<id>`) faria duas compras simultâneas sobreviverem ao *merge* por chave. Vendas, porém, não comutam com a validação de posição: duas vendas simultâneas podem ser validadas contra a mesma posição velha. Um livro-razão de dinheiro sob escrita concorrente exige uma transação fora do estado do agente, como em [Filas Distribuídas, Idempotência e *Transactional Outbox*](../architecture/distributed-queues-idempotency-and-outbox.md).

### 3. Concorrência Dentro do Turno: Chamadas Paralelas de *Tools*

Quando o modelo emite várias `function_call` numa só resposta, o ADK as executa como *tasks* de `asyncio`. Cada uma recebe seu próprio `ToolContext`, mas todas compartilham o mesmo dicionário de estado da sessão. Depois, os eventos de resposta são mesclados num único evento com `deep_merge_dicts` sobre os *deltas*.

Duas garantias decorrem disso, e ambas foram fixadas em teste:

* **Escritas distintas sobrevivem ao *merge*.** Duas compras de *tickers* diferentes na mesma resposta gravam a mesma chave `user:portfolio`. A segunda chamada lê o valor que a primeira já gravou no dicionário compartilhado, e o *merge* preserva o valor mais recente.
* **A guarda de duplicata em `temp:recorded_trades` funciona.** As *tools* do Portfolio Desk são síncronas e não fazem `await` entre ler e gravar. No *event loop* cooperativo, cada chamada roda inteira antes de a próxima começar, então a segunda chamada idêntica vê a primeira já registrada e é rejeitada.

A segunda garantia tem uma condição. Com `RunConfig.tool_thread_pool_config`, as *tools* passam a rodar em *threads* de verdade, e ler e gravar podem se intercalar. Nem `adk web` nem `adk api_server` ativam essa opção, mas um *runner* próprio pode ativá-la, e a garantia desaparece em silêncio. O mecanismo é o de [Concorrência Moderna em Python](../software-engineering/modern-python-concurrency.md): atomicidade cooperativa existe apenas entre pontos de `await`, e só enquanto se está no *event loop*.

### 4. Fronteiras de Serialização: Três Caminhos, Três Contratos

Um mesmo valor atravessa três fronteiras de serialização, e cada uma tem regras próprias:

| Fronteira | Quem serializa | Comportamento com `Decimal` | Consequência observada |
| :--- | :--- | :--- | :--- |
| Escrita aninhada no `State` | Comparação com a forma JSON | Escrita descartada | Perda silenciosa no turno seguinte |
| Persistência do evento | `model_dump(mode="json")` no `DatabaseSessionService` | Convertido em *string* | Funciona |
| Requisição ao modelo | `json.dumps` sobre um *dump* em modo Python | `TypeError` | Toda *tool* que devolvia valor monetário quebrava na inferência |

O erro da terceira linha passou por uma verificação que testou apenas a segunda: confirmar que um retorno com `Decimal` persiste no banco não diz nada sobre a requisição ao Gemini. A correção foi anotar os valores de saída para serializarem como *string*, com um teste que verifica o resultado de **cada** *tool* dentro de uma requisição real ao modelo.

A entrada tem o problema simétrico. Desde a 2.14, parâmetros `Enum` chegam como membros, mas a validação de argumentos (`FUNCTION_TOOL_ARG_VALIDATION`) continua desligada por padrão: uma quantidade fracionária como `100.5` chega à *tool* como `float`, sem validação. Na 2.11, um `side` anotado como `Side` chegava como a *string* `"buy"`, falhava na comparação por identidade com `Side.BUY` e a compra era **aplicada como venda**. A regra que sobra é a de [Anatomia do *Agentic Loop* e Ergonomia de Ferramentas](agentic-loop-and-tool-ergonomics.md): a assinatura tipada documenta o contrato para o modelo, mas não o garante em tempo de execução. A validação pertence à fronteira da *tool*, e o domínio deve rejeitar tipos errados em vez de interpretá-los.

---

## Parte III — Disciplina de Projeto

### 1. Um Único Portão para o Estado

No Portfolio Desk, `state.py` é o único módulo que conhece uma chave de estado. Ele funciona como uma camada anticorrupção entre o domínio e o `State` do *framework*:

* **Leituras decodificam para objetos de domínio congelados.** Nenhuma referência mutável ao dicionário armazenado escapa para uma *tool*, então a escrita *in-place* da Parte II.1 não pode ser escrita nem por descuido.
* **Escritas reatribuem o valor inteiro, já em forma JSON** (`model_dump(mode="json")`). Isso torna irrelevante a regra de igualdade JSON do *snapshot* e o comportamento de cada versão do ADK.
* **Estado corrompido falha alto.** Um valor que não passa na validação levanta erro. Não é um erro que o modelo possa corrigir, então ele não é devolvido como erro de *tool*.

### 2. Guardar o que Compõe, Derivar o que Divide

A carteira armazena **custo total em centavos** por posição, não preço médio. O preço médio é uma divisão: armazená-lo colocaria decimais de 28 dígitos no estado e faria a projeção dos eventos divergir do *snapshot* por arredondamento. Custo em centavos compõe exatamente sob a redução:

* **Compra:** $c' = c + q_t \cdot p_t$
* **Venda:** $c' = c - \text{round}_{\text{half-even}}\!\left(c \cdot \dfrac{q_t}{q}\right)$, que libera custo proporcional e mantém o preço médio, a regra de preço médio usada na apuração de imposto no Brasil.

O mesmo princípio vale para o cenário *what-if*. A chave `scenario` guarda **operações simuladas**, não uma carteira projetada. Cada simulação reaplica o cenário inteiro sobre a carteira real **atual**, então uma operação real registrada no meio da conversa aparece na projeção, em vez de a projeção ficar congelada sobre um *snapshot* velho.

### 3. Idempotência no Escopo Certo

O modelo às vezes emite duas chamadas idênticas de `record_trade` na mesma resposta. A guarda de duplicata precisa valer durante o turno inteiro, inclusive entre chamadas paralelas, e desaparecer depois, porque comprar duas vezes o mesmo lote em mensagens diferentes é legítimo. Esse é exatamente o contrato do escopo `temp:`. A ambiguidade restante ("comprei 100 PETR4 a 38,20 duas vezes") se resolve no contrato da *tool*: a *docstring* orienta uma única chamada com a quantidade somada, que produz o mesmo custo médio. É a mesma lógica de chaves de idempotência de [Filas Distribuídas, Idempotência e *Transactional Outbox*](../architecture/distributed-queues-idempotency-and-outbox.md), com o turno no lugar da requisição.

### 4. Estado no *Prompt* sem Quebrar o *Cache*

O modelo precisa saber se há um cenário ativo sem chamar uma *tool* para descobrir. O agente separa as instruções em duas, como em [Engenharia de Contexto como Memória Virtual](../architecture/context-engineering-and-virtual-memory.md):

* **`static_instruction`:** as regras fixas, que formam um prefixo imutável e cacheável no `system_instruction`.
* **`instruction` como `InstructionProvider`:** uma linha de status calculada a partir do estado **a cada chamada ao modelo**, com o número de posições e de operações simuladas. Com `static_instruction` presente, o ADK envia esse texto como conteúdo `user` rotulado, depois do histórico, sem tocar no prefixo.

A linha traz contagens, não a carteira. Injetar o `user:portfolio` inteiro duplicaria a *tool* `get_positions` e convidaria o modelo a responder valores de um texto possivelmente velho. Como o *provider* roda a cada chamada ao modelo, e não a cada turno, a contagem já reflete um `record_trade` feito no passo anterior do mesmo turno.

### 5. Quadro de Decisão de Escopo

| Pergunta sobre o valor | Escopo | Exemplo no Portfolio Desk |
| :--- | :--- | :--- |
| Precisa sobreviver ao fim da conversa e ser visto em outras? | `user:` | `user:portfolio` |
| Pertence a esta conversa e não pode vazar para outra? | Sem prefixo | `scenario` |
| Só faz sentido dentro do turno e precisa sumir depois? | `temp:` | `temp:recorded_trades`, `temp:llm_calls` |
| É igual para todos os usuários? | `app:`, ou código se for dado de referência | Catálogo de setores, no código |
| Precisa de transação ou de validação concorrente? | **Nenhum.** Use um armazenamento transacional fora do agente | Um livro-razão de produção |

---

## Parte IV — Medindo Agentes com Estado: Quando o *Eval* Vaza

### 1. Repetições que Compartilham o Usuário

A avaliação usa os *evalsets* nativos do ADK, com trajetória de *tools* comparada **com argumentos**, um juiz de resposta e um juiz de alucinação. Com uma rodada, os seis casos de *tool use* passaram. Com três rodadas (`--num_runs 3`), três casos passaram a reprovar de forma intermitente no juiz de resposta. A leitura das respostas reprovadas mostrou que o juiz estava certo: o agente respondeu "200 ações" num caso com uma única compra, e "400" e "600" em outro.

O mecanismo está no `LocalEvalService`:

* Cada repetição recebe uma **sessão nova**. O ADK descarta de propósito um `session_id` fixo, para que a repetição não reaproveite a sessão anterior.
* Todas as repetições usam o mesmo `app_name` e o mesmo `user_id`, no **mesmo** `InMemorySessionService`.
* As repetições rodam em paralelo, com paralelismo padrão 4.

O ADK isola o escopo de sessão entre repetições, mas o escopo `user:`, justamente o que este agente usa, atravessa todas elas. A taxa de acerto media o vazamento de estado, não a estabilidade do agente.

### 2. Quatro Correções na Medição, Nenhuma no Agente

1. **Um usuário por caso**, porque o serviço de sessão é compartilhado por todos os casos do *evalset*.
2. **Todo caso declara a carteira inicial, inclusive a vazia.** Criar a sessão com `user:portfolio` no `session_input.state` sobrescreve o valor deixado por outra repetição.
3. **Repetições em sequência (`--parallelism 1`).** A semente zera a carteira na criação da sessão, mas, em paralelo, outra repetição ainda poderia gravar entre a criação e a execução.
4. **Todos os *evalsets* sempre rodam.** O `adk eval` sai com código 1 quando um caso reprova, o que interrompia o `make` antes do *evalset* de *guardrails*.

Depois das correções, os oito casos dos dois *evalsets* passaram nas três rodadas. O caso de simulação acertou os argumentos exatos: o modelo consultou a carteira antes de simular a venda de 75 das 150 ações.

Um teste offline protege essas correções. Ele reexecuta cada trajetória esperada contra as *tools* reais, partindo do estado declarado no caso, e verifica que cada caso tem usuário próprio e carteira inicial explícita. Um gabarito numérico errado reprova o `make ci` antes de qualquer token ser gasto.

### 3. O Juiz que se Abstém

O `hallucinations_v1` divide a resposta em frases e pede a um validador um rótulo por frase, no formato `sentence: … / label: …`. O *parser* do ADK lê esse formato por expressão regular. Às vezes o modelo-juiz responde em JSON com os mesmos campos. A expressão regular não encontra nenhum bloco, a resposta fica sem nota, e o caso passa como `NOT_EVALUATED`. O log de depuração mostrou o validador rotulando a frase corretamente como `supported` nas três rodadas: o que falhou foi o formato, não o julgamento.

| Juiz | Abstenções medidas |
| :--- | :--- |
| `gemini-pro-latest` | 1 em 18 respostas |
| `gemini-flash-latest` | 1 em 36 respostas |

Com amostras desse tamanho, nenhum dos dois juízes segue o formato de forma comprovadamente melhor. A abstenção aparece como `-` na lista de notas por rodada e é invisível numa avaliação de rodada única. É um caso concreto da meta-avaliação de [Engenharia de Avaliação de LLMs](llm-eval-harnesses-and-meta-evaluation.md): antes de confiar numa métrica, é preciso saber quando ela deixa de medir.

---

## Parte V — Antipadrões e Invariantes

### 1. Antipadrões Recorrentes

* **Dicionário persistente:** ler uma chave de estado, alterar o objeto devolvido e assumir que a mudança foi salva. O resultado depende da versão do ADK e do tipo do valor, e a falha só aparece no turno seguinte.
* **Ler-modificar-escrever em escopo compartilhado:** recalcular o valor inteiro de uma chave `user:` a partir de uma leitura feita no início da invocação. Sob concorrência, a última escrita apaga a anterior.
* ***Snapshot* como fonte da verdade:** guardar só o valor derivado, sem um log do qual ele possa ser reconstruído e auditado.
* **Tipo anotado tomado como validação:** confiar que a anotação da *tool* garante o tipo do argumento recebido em tempo de execução.
* **Verificar uma fronteira de serialização e concluir sobre outra.**
* ***Eval* de rodada única com estado compartilhado:** uma taxa de acerto que não isola o estado entre casos e entre repetições mede o vazamento, não o agente.

### 2. Invariantes Arquiteturais

1. **O log de eventos é a fonte da verdade.** Todo estado persistente que importa precisa ser reconstruível a partir dos eventos, e a reconstrução precisa estar coberta por teste.
2. **Toda escrita de estado reatribui um valor JSON inteiro.** Nunca se altera o objeto devolvido por uma leitura.
3. **Uma única camada conhece as chaves de estado** e traduz entre o domínio tipado e a forma serializada.
4. **O escopo segue o ciclo de vida do valor.** O escopo mais curto que atende ao requisito vence, com `temp:` como padrão para o que é do turno.
5. **Escopos compartilhados não são transacionais.** Invariantes sob concorrência, como "não vender mais do que se tem", exigem um armazenamento com transação fora do estado do agente.
6. **O comportamento do *framework* é fixado em testes de caracterização.** Uma atualização que muda uma premissa deve quebrar um teste, e não uma conversa em produção.
7. **Cada caso de avaliação declara o estado de que parte,** inclusive o vazio, e as repetições não compartilham estado mutável.

---

## Referências e Leituras Recomendadas

### Event Sourcing, Imutabilidade e Isolamento

* **FOWLER, Martin.** *Event Sourcing*. martinfowler.com, 2005. Disponível em: [https://martinfowler.com/eaaDev/EventSourcing.html](https://martinfowler.com/eaaDev/EventSourcing.html). *(O estado da aplicação como redução de uma sequência de eventos, com reconstrução e consultas temporais).*
* **HELLAND, Pat.** *Immutability Changes Everything*. Proceedings of the 7th Biennial Conference on Innovative Data Systems Research (CIDR), 2015. *(O log imutável como verdade e os bancos de dados como cache de um subconjunto dele).*
* **BERENSON, Hal et al.** *A Critique of ANSI SQL Isolation Levels*. Proceedings of the 1995 ACM SIGMOD International Conference on Management of Data, p. 1–10, 1995. *(Definição formal da anomalia P4, lost update).*
* **KLEPPMANN, Martin.** *Designing Data-Intensive Applications*. O'Reilly Media, 2017. *(Capítulos 7 e 11: transações, lost updates e logs derivados como fonte de estado).*
* **SHAPIRO, Marc et al.** *Conflict-Free Replicated Data Types*. Stabilization, Safety, and Security of Distributed Systems (SSS), Springer, 2011. *(Operações comutativas como base para merges sem coordenação, e seus limites).*

### Documentação de Referência (Google ADK)

* **GOOGLE.** *Agent Development Kit — Sessions*. Disponível em: [https://adk.dev/sessions/session/](https://adk.dev/sessions/session/). *(SessionService, ciclo de vida da sessão e implementações em memória, banco de dados e Vertex AI).*
* **GOOGLE.** *Agent Development Kit — State*. Disponível em: [https://adk.dev/sessions/state/](https://adk.dev/sessions/state/). *(Prefixos de escopo, state_delta, append_event e o alerta sobre modificação direta do estado).*
* **GOOGLE.** *Agent Development Kit — Evaluation*. Disponível em: [https://adk.dev/evaluate/](https://adk.dev/evaluate/). *(Evalsets, critérios de trajetória e de resposta e execução repetida).*
* **GOOGLE.** *adk-python*. Código-fonte do ADK para Python, versão 2.16.0. Disponível em: [https://github.com/google/adk-python](https://github.com/google/adk-python). *(Fonte primária dos comportamentos descritos: `sessions/state.py`, `sessions/base_session_service.py`, `flows/llm_flows/tools/_batch_executor.py` e `evaluation/local_eval_service.py`).*

### Implementações de Referência e Pergaminhos Relacionados

* **CARVALHO, Caio.** *adk-02-portfolio-desk: Google ADK Conversational Portfolio Agent with Scoped Session State, Event-Sourced Ledger & Characterization Tests*. Disponível em: [https://github.com/carvalhocaio/adk-02-portfolio-desk](https://github.com/carvalhocaio/adk-02-portfolio-desk).
* **CARVALHO, Caio.** *adk-01-pit-wall: Google ADK Agent with Typed Async Function Tools & Trajectory Evals*. Disponível em: [https://github.com/carvalhocaio/adk-01-pit-wall](https://github.com/carvalhocaio/adk-01-pit-wall).
* **CARVALHO, Caio.** *Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching*. Densho, 2026. Disponível em: [Engenharia de Contexto como Memória Virtual](../architecture/context-engineering-and-virtual-memory.md).
* **CARVALHO, Caio.** *Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox*. Densho, 2026. Disponível em: [Filas Distribuídas, Idempotência e Outbox](../architecture/distributed-queues-idempotency-and-outbox.md).
* **CARVALHO, Caio.** *Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound*. Densho, 2026. Disponível em: [Concorrência Moderna em Python](../software-engineering/modern-python-concurrency.md).
* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação*. Densho, 2026. Disponível em: [Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](llm-eval-harnesses-and-meta-evaluation.md).
