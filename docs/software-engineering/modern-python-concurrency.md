---
title: "Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound"
description: "Anatomia do event loop cooperativo, concorrência estruturada com TaskGroup, impacto do GIL, execução free-threaded (PEP 703) e subinterpreters (PEP 734) em sistemas de alto desempenho."
status: mastered
tags:
  - software-engineering
  - python
  - concurrency
  - asyncio
  - architecture
  - performance
---

# Concorrência Moderna em Python: *Event Loop*, *Structured Concurrency* e Isolamento CPU-Bound

> *"Concorrência diz respeito à estrutura de composição de tarefas independentes; paralelismo diz respeito à execução simultânea no silício. Misturar ambos sob uma única primitiva de runtime produz gargalos invisíveis ou corrupção de estado."*

Na construção de servidores MCP, orquestradores de agentes autônomos e *pipelines* de engenharia de alto rendimento em Python, a escolha do modelo de execução determina diretamente a latência de cauda (*tail latency*), o consumo de memória e a resiliência a falhas parciais. Durante mais de duas décadas, o ecossistema tratou o **Global Interpreter Lock (GIL)** como um limite monolítico e imutável — empurrando cargas heterogêneas indiscriminadamente para *threads* ineficazes em CPU ou para processos pesados via `multiprocessing`.

Com a consolidação da **concorrência estruturada** via `asyncio.TaskGroup` (Python 3.11+), a introdução de **múltiplos subinterpreters** na biblioteca padrão (**PEP 684 / PEP 734**) e a chegada do **modo *free-threaded*** sem GIL global (**PEP 703**), o CPython moderno oferece um espectro completo de primitivas de concorrência e isolamento. Este pergaminho destila a teoria subjacente, os mecanismos internos do *runtime* e os invariantes arquiteturais necessários para escolher e operar cada modelo sem degradação silenciosa.

---

## Parte I — Taxonomia de Execução: Concorrência vs. Paralelismo e Limites Físicos

### 1. Concorrência Estrutural vs. Paralelismo Físico

Embora frequentemente usados como sinônimos, **concorrência** e **paralelismo** descrevem propriedades ortogonais de um sistema computacional:

* **Concorrência (*Concurrency*):** é a capacidade de intercalar o progresso lógico de múltiplas tarefas sobre recursos compartilhados dentro de janelas de tempo sobrepostas. Um único núcleo físico de CPU pode executar milhares de tarefas concorrentes com alta eficiência sempre que o gargalo dominante for **espera por entrada e saída (*I/O-bound*)** — chamadas HTTP a provedores de LLM, consultas a bancos de dados, leitura de *sockets* ou comunicação JSON-RPC via `stdio`.
* **Paralelismo (*Parallelism*):** é a execução física simultânea de múltiplas sequências de instruções em núcleos de processamento distintos ($N_{\text{cores}} > 1$). Torna-se obrigatório quando o gargalo reside na taxa de instruções executadas pela CPU (**CPU-bound**) — análise sintática de AST, validação pesada de esquemas, compressão, criptografia ou cálculo numérico em Python puro.

Intercalar tarefas *CPU-bound* em um único núcleo não reduz o tempo total de processamento; apenas acrescenta sobrecarga de troca de contexto (*context switching*) e degrada a localidade de *cache* L1/L2. Inversamente, alocar processos pesados do sistema operacional para aguardar respostas ociosas de rede desperdiça memória residente (RSS) sem ganho proporcional de vazão.

### 2. A Lei de Amdahl e o Teto Assintótico de Escalabilidade

Mesmo quando o paralelismo físico é aplicável, a aceleração (*speedup*) obtida ao adicionar núcleos obedece à **Lei de Amdahl** (Amdahl, 1967). Seja $p \in [0, 1]$ a fração do tempo de execução de uma carga que é estritamente paralelizável e $s \ge 1$ o fator de paralelismo (número de núcleos ou *workers* paralelos disponíveis). A aceleração teórica máxima da latência é dada por:

$$S_{\text{latency}}(s) = \frac{1}{(1 - p) + \frac{p}{s}}$$

No limite em que a capacidade paralela cresce indefinidamente ($s \to \infty$), o ganho esbarra em um teto assintótico imposto exclusivamente pela fração serial residual $(1 - p)$:

$$\lim_{s \to \infty} S_{\text{latency}}(s) = \frac{1}{1 - p}$$

Esse resultado explica por que sistemas com contenção de travas (*locks*), serialização centralizada ou um trecho serial de apenas $10\%$ ($p = 0{,}90$) jamais ultrapassam $S_{\text{latency}} = 10\times$, mesmo executando em máquinas com 64 ou 128 núcleos. Em Python, toda região protegida por um bloqueio global de interpretador comporta-se matematicamente como parte da fração serial $(1 - p)$.

### 3. Anatomia do CPython GIL no Nível do *Runtime*

O **Global Interpreter Lock (GIL)** do CPython padrão é um *mutex* de processo que autoriza apenas uma *thread* do sistema operacional por vez a executar *bytecode* Python dentro de um interpretador. Sua existência histórica decorre do modelo de gerenciamento de memória baseado em **contagem de referências (*reference counting*)**:

* Cada objeto Python (`PyObject`) mantém um contador `ob_refcnt` em seu cabeçalho em C. Toda atribuição, passagem de argumento ou saída de escopo executa incrementos (`Py_INCREF`) e decrementos (`Py_DECREF`).
* Sem proteção contra condições de corrida (*race conditions*), duas *threads* alterando `ob_refcnt` simultaneamente poderiam perder atualizações — causando vazamentos de memória permanentes ou *use-after-free* fatal quando o contador atingisse zero prematuramente.
* O GIL protege tanto o `ob_refcnt` quanto estruturas internas compartilhadas (como `dict`, `list` e o estado de importação de módulos) sob uma única trava de baixa latência para código *single-threaded*.

#### Alternância Cooperativa de Bytecode e Liberação em Syscalls

Em builds padrão com GIL ativo, a alternância entre *threads* ocorre de duas maneiras distintas:

1. **Intervalo de troca de *bytecode* (`sys.getswitchinterval()`):** desde o Python 3.2, o *runtime* utiliza um temporizador (por padrão $5\text{ ms}$, configurável via `sys.setswitchinterval()`) ao longo do laço de avaliação (`_PyEval_EvalFrameDefault`). Quando o intervalo expira, a *thread* corrente é sinalizada para liberar o GIL no limite seguro entre instruções de *bytecode*, permitindo que outra *thread* pronta assuma a execução.
2. **Liberação explícita em *syscalls* bloqueantes em C:** antes de invocar chamadas bloqueantes do sistema operacional (`read`, `recv`, `select`/`epoll_wait`, `time.sleep`, ou operações de E/S em disco), extensões em C e a biblioteca padrão envolvem a chamada com as macros `Py_BEGIN_ALLOW_THREADS` e `Py_END_ALLOW_THREADS`, liberando o GIL durante a espera no kernel e readquirindo-o antes de tocar qualquer `PyObject`.

Essa distinção explica a assimetria clássica do `threading` em Python: *threads* tradicionais escalam razoavelmente para E/S bloqueante (porque aguardam fora do GIL), mas sofrem serialização severa — e frequentemente **degradação negativa de desempenho** por contenção de *mutex* e *ping-pong* de sinais entre núcleos — quando executam *bytecode* puro *CPU-bound*.

---

## Parte II — Multitarefa Cooperativa e *Structured Concurrency* (`asyncio` & `TaskGroup`)

### 1. Anatomia do *Event Loop* em `asyncio`

Quando a carga é intensiva em E/S com alta cardinalidade de conexões simultâneas (centenas ou milhares de requisições concorrentes), o custo de pilha (*stack*) por *thread* do SO (tipicamente megabytes de espaço virtual reservado) e o escalonamento preemptivo do kernel tornam-se ineficientes. O módulo `asyncio` substitui *threads* de SO por **multitarefa cooperativa** em uma única *thread* coordenada por um **Event Loop**:

1. **Multiplexação de descritores não bloqueantes:** todos os *sockets* e descritores de arquivo gerenciados operam em modo não bloqueante (`O_NONBLOCK`) e são registrados em um seletor nativo do sistema operacional (`selectors.DefaultSelector`): **`epoll`** no Linux, **`kqueue`** no macOS/BSD e **`IOCP`** (via *ProactorEventLoop*) no Windows. Em vez de bloquear uma *thread* por conexão, o laço suspende-se em uma única chamada ao kernel até que um ou mais descritores sinalizem prontidão de leitura ou escrita.
2. **Corrotinas (`async def` / `await`):** compiladas como máquinas de estado suspensíveis (análogas a geradores na camada de *frame*). Ao encontrar uma operação `await`, a corrotina cede explicitamente o controle de volta ao *Event Loop* preservando suas variáveis locais e seu ponteiro de instrução no *heap*.
3. **`Future` e `Task`:** um `Future` representa o *placeholder* de um resultado ainda não disponível, com lista de *callbacks* de continuação. Uma `Task` é uma subclasse especializada de `Future` que envolve uma corrotina e agenda automaticamente seu próximo passo (`step()`) na fila de prontos do *Event Loop* sempre que o `Future` aguardado é resolvido.

### 2. Concorrência Não Estruturada vs. *Structured Concurrency*

No modelo legado de `asyncio`, o disparo de trabalho concorrente utilizava `asyncio.create_task()` isolado (*fire-and-forget*) ou `asyncio.gather()`. Conforme formalizado por Martin Sustrik (2016) e Nathaniel J. Smith (2018) em *Notes on structured concurrency, or: Go statement considered harmful*, primitivas que permitem a uma tarefa filha sobreviver ao escopo léxico de quem a criou reproduzem o mesmo problema estrutural do comando `GOTO`: rompem a composicionalidade do fluxo de controle, dificultam a propagação de erros e vazam recursos em segundo plano.

As fragilidades práticas do padrão legado manifestam-se em três pontos críticos:

* **Tarefas órfãs (*Orphaned Tasks*):** se uma função cria uma `Task` com `create_task()` e sai antecipadamente por erro ou *timeout*, a tarefa continua executando em segundo plano sem supervisor, mantendo conexões abertas ou escrevendo em recursos já encerrados; se ninguém aguardar a referência, exceções não capturadas ficam silenciosas até a coleta de lixo (*Task exception was never retrieved*).
* **Cancelamento incompleto no `asyncio.gather()`:** por padrão (`return_exceptions=False`), quando uma das corrotinas passadas a `gather()` levanta uma exceção, o `gather()` propaga imediatamente o erro ao chamador, mas **não cancela automaticamente as tarefas irmãs** ainda em andamento — deixando requisições de rede ou chamadas de ferramentas consumindo recursos sem dono.

A partir do Python 3.11, **`asyncio.TaskGroup`** implementa **Concorrência Estruturada** nativa na biblioteca padrão por meio de um gerenciador de contexto assíncrono (`async with`):

```python
async def run_parallel_tools(calls: list[ToolCall]) -> list[ToolResult]:
    async with asyncio.TaskGroup() as tg:
        tasks = [tg.create_task(execute_tool(call)) for call in calls]
    return [task.result() for task in tasks]
```

O `TaskGroup` impõe três invariantes estritos de tempo de vida e tratamento de falhas:

1. **Fronteira léxica fechada:** o bloco `async with asyncio.TaskGroup() as tg:` só é encerrado após **todas** as tarefas criadas em `tg` (incluindo novas tarefas adicionadas dinamicamente antes da saída) terem terminado — seja por conclusão normal, seja por cancelamento. Nenhuma tarefa filha pode escapar da função que a gerou.
2. **Cancelamento automático em cascata (*Fail-Fast*):** na primeira exceção não tratada (exceto `asyncio.CancelledError`) lançada por qualquer tarefa filha ou pelo próprio corpo do `async with`, o `TaskGroup` cancela imediatamente todas as tarefas irmãs restantes e aguarda sua finalização limpa (permitindo execução de blocos `finally` e `async with` internos) antes de sair do contexto.
3. **Agregação via `ExceptionGroup` e `except*`:** como múltiplas tarefas irmãs podem falhar simultaneamente durante o desligamento ou antes de processar o cancelamento, todas as exceções não-cancelamento coletadas são encapsuladas em um `ExceptionGroup` (PEP 654), permitindo tratamento granular por tipo sem perder rastreabilidade de erros concorrentes:

```python
try:
    results = await run_parallel_tools(calls)
except* TimeoutError as eg:
    handle_timeouts(eg.exceptions)
except* ValueError as eg:
    handle_validation_errors(eg.exceptions)
```

### 3. O Modo de Falha Cardinal: *Event Loop Starvation*

Porque o *Event Loop* executa todas as corrotinas cooperativamente dentro de uma **única *thread***, o contrato fundamental do `asyncio` é que o tempo entre dois pontos de `await` seja da ordem de microssegundos ou poucos milissegundos.

Se qualquer corrotina executar uma operação síncrona bloqueante (ex.: `time.sleep()`, `requests.get()`, drivers síncronos de banco de dados) ou uma computação intensiva de CPU (análise AST de repositórios extensos, *backtracking* exponencial em expressões regulares, serialização JSON de *payloads* de dezenas de megabytes), o *Event Loop* **congela integralmente**:

* Descritores prontos no `epoll`/`kqueue` deixam de ser drenados, acumulando *buffers* TCP no kernel.
* *Heartbeats* de protocolo (como `ping`/`pong` WebSocket, *keep-alives* gRPC ou *timeouts* de requisições JSON-RPC em servidores MCP) expiram em cascata.
* Todas as sessões e turnos concorrentes de um agente sofrem bloqueio de cabeça de fila (*head-of-line blocking*), ainda que a máquina possua núcleos de CPU inteiramente ociosos.

---

## Parte III — Superando o GIL: *Multiprocessing*, *Subinterpreters* (PEP 734) e *Free-Threaded Python* (PEP 703)

Quando o perfil da carga exige **paralelismo real em múltiplos núcleos** para processamento *CPU-bound*, o CPython contemporâneo oferece três arquiteturas distintas, cada qual com compromissos precisos entre isolamento de falhas, custo de comunicação e modelo de memória.

### 1. Processos Isolados (`ProcessPoolExecutor` / `multiprocessing`)

Cada *worker* é um processo completo do sistema operacional com espaço de endereçamento virtual próprio e sua própria instância do interpretador e do GIL.

* **Vantagens:** isolamento total de falhas (um *segfault* em extensão C ou vazamento de memória em um *worker* não corrompe o processo coordenador) e compatibilidade universal com qualquer biblioteca Python existente.
* **Custos estruturais:**
    * **Latência de inicialização e memória:** criar processos (especialmente via `spawn`, padrão seguro em sistemas modernos para evitar *deadlocks* de *fork* com *threads* ativas) replica tabelas de importação e estruturas do interpretador. Mesmo com `fork` em Linux, o mecanismo de *Copy-on-Write* (CoW) das páginas de memória do kernel é rapidamente invalidado em Python porque a simples leitura de objetos compartilhados incrementa `ob_refcnt`, sujando páginas inteiras e multiplicando o consumo de RSS.
    * **Sobrecarga de serialização (IPC):** toda passagem de argumentos e retornos atravessa *pipes* ou *sockets* via `pickle` (exceto quando explicitamente estruturada sobre `multiprocessing.shared_memory`), podendo anular o ganho de paralelismo se o custo de serializar superar o custo computacional da tarefa.

### 2. Múltiplos Subinterpreters (`concurrent.interpreters` — PEP 684 / PEP 734)

Enquanto um processo tradicional hospeda apenas um interpretador Python, a infraestrutura C interna do CPython suporta múltiplos **subinterpreters** isolados dentro do **mesmo processo do sistema operacional**. Com a **PEP 684** (GIL por interpretador, Python 3.12+) e a **PEP 734** (`concurrent.interpreters` e `concurrent.futures.InterpreterPoolExecutor` na biblioteca padrão do Python 3.14), esse modelo torna-se acessível em Python puro:

* **GIL independente por interpretador:** cada subinterpreter possui seu próprio estado de módulos (`sys.modules`), seus próprios objetos *built-in* e **seu próprio GIL isolado**. Quando combinados com *threads* nativas (ou gerenciados via `InterpreterPoolExecutor`), múltiplos subinterpreters executam *bytecode* Python em paralelo real em núcleos distintos sem competir pelo mesmo bloqueio.
* **Modelo *Share Nothing* (CSP / *Actor*):** por padrão, objetos mutáveis (`PyObject`) não são compartilhados diretamente entre interpretadores — eliminando condições de corrida em estado mutável. A comunicação ocorre por canais explícitos e filas entre interpretadores (`interpreters.create_queue()`), suportando passagem de tipos imutáveis simples e *buffers* com potencial de *zero-copy* sem a latência de criação de processos do SO nem o custo de `pickle` para objetos suportados.

### 3. Python *Free-Threaded* (`--disable-gil` — PEP 703)

Proposta por Sam Gross e aceita pela comunidade Python a partir do Python 3.13 (como *build* experimental `python3.13t`, evoluindo para suporte consolidado no Python 3.14), a **PEP 703** remove o bloqueio global do processo para permitir *multithreading* com memória compartilhada verdadeira em múltiplos núcleos:

* **Contagem de referências enviesada (*Biased Reference Counting*):** como a maioria dos objetos pertence exclusivamente a uma *thread* criadora (`ob_tid`), o incremento e decremento local (`ob_ref_local`) permanece não atômico e rápido; apenas objetos efetivamente compartilhados entre *threads* recorrem a contadores atômicos (`ob_ref_shared`).
* **Imortalização e contagem adiada (*Immortalization & Deferred Reference Counting*):** constantes globais ubíquas (`None`, `True`, `False`, pequenos inteiros) são marcadas como imortais (tornando `Py_INCREF`/`Py_DECREF` operações nulas), enquanto objetos altamente disputados como módulos, funções e classes utilizam contagem adiada reconciliada pelo coletor de lixo, evitando *cache-line bouncing* entre núcleos.
* **Alocação concorrente e travas granulares:** o alocador `pymalloc` dependente do GIL cede espaço ao **`mimalloc`** *thread-safe*, e contêineres nativos (`list`, `dict`, `set`) passam a ser protegidos por travas por objeto e seções críticas (`Py_BEGIN_CRITICAL_SECTION`) para preservar a integridade estrutural interna do *runtime*.
* **Introspecção e *fallback* de segurança:** o código em execução pode verificar o estado do bloqueio via `sys._is_gil_enabled()`. Caso uma extensão em C legada não declare suporte explícito a *free-threading* (`Py_MOD_GIL_NOT_USED`), o interpretador reabilita automaticamente o GIL (comportamento também controlável via `PYTHON_GIL=1` ou `-X gil=1`). Crucialmente, **a ausência do GIL expõe código Python comum a condições de corrida reais em estado mutável compartilhado**, exigindo disciplina explícita de sincronização.

### 4. Árvore de Decisão Arquitetural de Despacho

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    A["Carga de Trabalho em Python"] --> B{"Gargalo Dominante?"}
    B -->|"Espera de Rede / Disco (I/O-Bound)"| C{"Interface Async Nativa Disponível?"}
    C -->|"Sim (Alta Cardinalidade)"| D["asyncio.TaskGroup (Event Loop Cooperativo)"]
    C -->|"Não (Driver Síncrono Legado)"| E["asyncio.to_thread / ThreadPoolExecutor"]
    B -->|"Computação Intensa (CPU-Bound)"| F{"Requer Isolamento de Falha / Extensão C Não Segura?"}
    F -->|"Sim (Crash Isolation / Memória Isolada)"| G["ProcessPoolExecutor (Processos SO + IPC)"]
    F -->|"Não (Execução no Mesmo Processo)"| H{"Modelo de Memória e Comunicação?"}
    H -->|"Share-Nothing / Mensagens (CSP)"| I["concurrent.interpreters / InterpreterPoolExecutor (PEP 734)"]
    H -->|"Memória Compartilhada + Builds 3.13t/3.14t+"| J["Free-Threaded Python + Locks Explícitos (PEP 703)"]
```

### 5. Matriz Comparativa de Modelos de Concorrência e Paralelismo

| Modelo de Execução | Modelo de Memória | Comportamento do GIL | Custo de Troca de Contexto | Isolamento de Falhas | Perfil Ideal de Carga (*Workload*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Corrotinas (`asyncio.TaskGroup`)** | Memória compartilhada em *thread* única (sem corrida preemptiva entre *awaits*) | Irrelevante (1 *thread* executando *bytecode*; sem contenção) | Mínimo (nanossegundos em *user-space*; troca cooperativa) | Baixo no processo (exceção não tratada exige contenção via `TaskGroup`; *starvation* afeta tudo) | E/S massiva concorrente: clientes HTTP/MCP, gateways, *streaming* e orquestração de agentes. |
| **Threads (`threading` / GIL padrão)** | Memória compartilhada no processo | Um único GIL compartilhado; liberado apenas em *syscalls* C bloqueantes | Moderado (troca preemptiva no kernel + aquisição do GIL) | Baixo (estado global compartilhado e *segfault* derruba o processo) | Integração com bibliotecas *I/O-bound* síncronas bloqueantes (`sqlite3`, SDKs legados) via `to_thread`. |
| **Subinterpreters (`concurrent.interpreters`)** | Isolado por interpretador (*Share Nothing* + canais/filas) | Um GIL independente por subinterpreter (paralelismo real) | Moderado (*threads* de SO por interpretador, sem `fork`/`spawn` de processo) | Médio-Alto (estado Python e `sys.modules` isolados; *segfault* em C ainda afeta o processo) | Paralelismo *CPU-bound* puro com isolamento de estado no mesmo processo e baixa latência de inicialização. |
| **Processos (`ProcessPoolExecutor`)** | Espaço de endereçamento isolado por processo do SO | Um GIL isolado por processo (zero contenção entre processos) | Alto (troca de contexto entre processos + serialização IPC `pickle`) | Máximo (falha fatal ou vazamento de memória em um *worker* não derruba os demais) | Tarefas *CPU-bound* de grão grosso, isolamento de código não confiável ou extensões C sem suporte a *free-threading*. |
| **Free-Threaded (`No-GIL` — PEP 703)** | Memória compartilhada verdadeira entre *threads* | GIL desativado (`sys._is_gil_enabled() == False`); travas por objeto | Moderado (troca preemptiva do SO sem gargalo de trava global) | Baixo (exige travas explícitas contra *data races*; *segfault* afeta todo o processo) | Cargas *CPU-bound* com grandes estruturas compartilhadas em memória (grafos, matrizes, *pipelines* de inferência local) sem custo de IPC. |

---

## Parte IV — Antipadrões de Concorrência e Regras de Disciplina Operacional

### 1. Modos de Falha Recorrentes em Produção

A maioria dos incidentes de latência e corrupção em serviços Python concorrentes origina-se de três antipadrões estruturais:

* **Envenenamento Síncrono do *Event Loop* (*Sync-in-Async Poisoning*):** invocar drivers bloqueantes de banco de dados, `requests.get()`, leitura síncrona de grandes arquivos ou `subprocess.run()` diretamente no corpo de funções `async def`. O código compila e passa em testes unitários isolados com carga unitária ($N = 1$), mas congela o *Event Loop* sob tráfego concorrente real. Chamadas síncronas inevitáveis devem ser delegadas a *workers* dedicados (`await asyncio.to_thread(...)` ou `await asyncio.create_subprocess_exec(...)`), enquanto cargas *CPU-bound* devem ser despachadas para `ProcessPoolExecutor` ou `InterpreterPoolExecutor` via `loop.run_in_executor()`.
* **Concorrência Sem Limite (*Unbounded Concurrency / Thundering Herd*):** disparar `tg.create_task()` sobre milhares de itens simultâneos contra uma API externa ou um banco local SQLite sem controle de contrapressão (*backpressure*). Em vez de acelerar a execução, o enxame simultâneo esgota *pools* de conexões, dispara respostas HTTP `429 Too Many Requests` ou provoca erros `SQLITE_BUSY` por contenção simultânea de escrita. Todo *fan-out* sobre recursos externos finitos deve ser limitado por **`asyncio.Semaphore`** ou por filas acotadas (`asyncio.Queue(maxsize=...)`) com um conjunto fixo de *workers*.
* **Estado Mutável Compartilhado em Código *Free-Threaded*:** assumir que instruções curtas em sintaxe Python são atômicas quando o GIL está desativado. Uma expressão aparentemente simples como `counter += 1` compila para múltiplas instruções de *bytecode* (leitura do atributo ou global, soma binária e reatribuição), e padrões *check-then-act* sobre dicionários (`if key not in cache: cache[key] = compute()`) deixam de ser serializados pelo GIL. Sem travas explícitas (`threading.Lock`) ou comunicação imutável por mensagens, builds *free-threaded* produzem atualizações perdidas intermitentes e difíceis de reproduzir.

### 2. Regras de Disciplina Operacional

1. **Nunca adotar paralelismo antes de isolar e medir o gargalo:** utilize *profiling* de tempo de parede e de CPU (`cProfile`, `py-spy`, ou rastreamento de duração de *callbacks* lentos no `asyncio` com `PYTHONASYNCIODEBUG=1` / `loop.slow_callback_duration`) antes de introduzir *pools* ou *free-threading*. Pela Lei de Amdahl, paralelizar o trecho errado não altera a latência de ponta a ponta.
2. **Proibir criação solta de tarefas (*No Fire-and-Forget*):** toda tarefa assíncrona deve pertencer a um `asyncio.TaskGroup` com escopo léxico definido ou a um ciclo de vida explícito gerenciado (como *lifespan hooks* com cancelamento e `await` garantidos no encerramento).
3. **Separar fronteiras de *Event Loop* e *Executor* em servidores MCP e agentes:** um servidor MCP sobre `stdio` ou SSE mantém o protocolo responsivo no *Event Loop* apenas se indexação lexical, *parsing* AST, compressão ou chamadas síncronas forem isoladas fora da *thread* do laço e limitadas por semáforos explícitos.
4. **Impor contrapressão desde a concepção (*Bounded Queues & Semaphores*):** filas de trabalho e despachos paralelos de ferramentas devem sempre declarar capacidade máxima finita e políticas claras de *timeout* (`asyncio.timeout`), evitando crescimento ilimitado de memória sob degradação *downstream*.
5. **Validar segurança de *threads* em modo *No-GIL* com testes determinísticos e contenção de estado:** ao migrar cargas para `python3.13t`/`3.14t+`, trate todo estado mutável compartilhado entre *threads* com o mesmo rigor de linguagens com memória compartilhada real (C++/Go/Rust): prefira dados imutáveis, confinamento por *thread* ou sincronização explícita sob `Lock`.

---

## Referências e Leituras Recomendadas

### Teoria de Concorrência, Lei de Amdahl e *Structured Concurrency*

* **AMDAHL, Gene M.** *Validity of the Single Processor Approach to Achieving Large Scale Computing Capabilities*. AFIPS Conference Proceedings, v. 30, p. 483–485, 1967. *(Formulação original da Lei de Amdahl e limites assintóticos impostos por frações seriais).*
* **SUSTRIK, Martin.** *Structured Concurrency*. 2016. *(Formulação original do termo e do encapsulamento de tempo de vida de tarefas concorrentes).*
* **SMITH, Nathaniel J.** *Notes on structured concurrency, or: Go statement considered harmful*. 2018. *(Fundamento teórico adotado no design de `asyncio.TaskGroup` e `ExceptionGroup`).*

### Especificações do CPython e Documentação Oficial

* **GROSS, Sam.** *PEP 703 – Making the Global Interpreter Lock Optional in CPython*. Python Enhancement Proposals, 2023. *(Especificação técnica do modo free-threaded, biased reference counting, deferred reference counting e mimalloc).*
* **SNOW, Eric.** *PEP 734 – Multiple Interpreters in the Stdlib* & *PEP 684 – A Per-Interpreter GIL*. Python Enhancement Proposals, 2023–2024. *(Isolamento de GIL por interpretador, módulo `concurrent.interpreters` e `InterpreterPoolExecutor`).*
* **PYTHON SOFTWARE FOUNDATION.** *`asyncio` — Asynchronous I/O (`TaskGroup`, Event Loop)* & *`concurrent.interpreters` — Multiple interpreters in the same process*. Python Official Documentation. Disponível em: [https://docs.python.org/3/library/asyncio.html](https://docs.python.org/3/library/asyncio.html).
* **REAL PYTHON.** *Speed Up Your Python Program With Concurrency* & *Async IO in Python: A Complete Walkthrough*. Disponível em: [https://realpython.com/](https://realpython.com/).

### Pergaminhos Relacionados

* **CARVALHO, Caio.** *Memória Arquitetural Local-First, Indexação Lexical e MCP*. Densho, 2026. Disponível em: [Memória Arquitetural Local-First, Indexação Lexical e MCP](../architecture/local-first-architectural-memory-mcp.md).
* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](../ai-agents/agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Qualidade de Oráculos de Teste, AST e Mutation Testing*. Densho, 2026. Disponível em: [Qualidade de Oráculos de Teste, AST e Mutation Testing](test-oracle-quality-and-mutation-testing.md).
* **CARVALHO, Caio.** *Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox*. Densho, 2026. Disponível em: [Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox](../architecture/distributed-queues-idempotency-and-outbox.md).
* **CARVALHO, Caio.** *Estado de Agentes como Projeção de Eventos: Escopos, Concorrência e Fronteiras de Serialização no Google ADK*. Densho, 2026. Disponível em: [Estado de Agentes como Projeção de Eventos no Google ADK](../ai-agents/agent-state-as-event-projection-adk.md).
