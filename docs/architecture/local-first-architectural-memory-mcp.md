---
title: Memória Arquitetural Local-First, Indexação Lexical e MCP
description: Arquitetura de contexto persistente para agentes de CLI, recuperação lexical BM25 com SQLite FTS5 versus embeddings vetoriais, sincronização incremental e o protocolo MCP.
status: mastered
tags:
  - architecture
  - mcp
  - information-retrieval
  - local-first
  - ai-agents
  - context-engineering
---

# Memória Arquitetural *Local-First*, Indexação Lexical e MCP

> *"A memória de um agente não deve residir no tamanho bruto de sua janela de contexto, mas na precisão determinística com que recupera decisões validadas no momento em que precisa planejar."*

Na engenharia de software assistida por agentes de linha de comando (como Claude Code CLI e Antigravity), cada nova sessão em um repositório recém-criado tende a começar em estado de tabula rasa. Embora o agente consiga consultar documentações externas de bibliotecas atualizadas, ele desconhece o patrimônio arquitetural acumulado pelo próprio engenheiro ao longo de dezenas de repositórios anteriores — *toolchains* padronizadas, *pipelines* de avaliação, contratos de CI e decisões de *system design* já validadas em produção.

Este pergaminho formaliza a arquitetura de sistemas de **memória arquitetural *local-first*** para agentes de CLI, contrastando recuperação lexical exata (**BM25 / SQLite FTS5**) contra busca vetorial densa e especificando o desenho de interfaces **MCP (*Model Context Protocol*)** orientadas por orçamento de tokens, sincronização incremental e menor privilégio.

---

## Parte I — O Problema da Amnésia Inter-Repositórios e a Degradação de Contexto (*Context Rot*)

### 1. Amnésia Estrutural e o Fenômeno *Lost in the Middle*

Agentes baseados em *Large Language Models* operam sem estado persistente entre sessões e sem visibilidade nativa além do diretório de trabalho corrente. Quando confrontados com um problema de planejamento arquitetural — como estruturar um novo serviço Python ou calibrar um avaliador de modelos —, modelos sem acesso ao histórico multi-repositório regridem a padrões genéricos de treinamento, descartando convenções locais e invariantes já testados.

A solução intuitiva de expandir indefinidamente o *prompt* de sistema com arquivos de referência inteiros esbarra em duas limitações físicas das arquiteturas *Transformer*:

1. **Degradação posicional (*Lost in the Middle*):** conforme demonstrado por Liu et al. (2023), a acurácia de modelos de linguagem na recuperação e síntese de informações cai de forma acentuada em forma de curva em "U" quando evidências críticas ficam enterradas no meio de janelas longas, mesmo dentro do limite nominal de tokens do modelo.
2. **Apodrecimento de contexto (*Context Rot*):** o acúmulo de artefatos irrelevantes ou ruidosos (*lockfiles*, árvores de diretórios completas, código de testes não relacionados) compete pela distribuição de atenção (*attention dilution*), elevando latência, custo computacional e taxa de alucinação estrutural.

### 2. Injeção Estática vs. Recuperação Dinâmica *Just-in-Time*

A engenharia de contexto moderna substitui a pré-carga monolítica por **recuperação dinâmica sob demanda (*just-in-time retrieval*)** sujeita a um orçamento estrito de tokens:

| Dimensão | Injeção Estática de Contexto | Recuperação Dinâmica *Just-in-Time* |
| :--- | :--- | :--- |
| **Mecanismo** | Despejo antecipado de documentos, árvores e código no *system prompt*. | Consulta progressiva via ferramentas estruturadas apenas quando uma tarefa exige evidência. |
| **Escala inter-repositórios** | Inviável: dezenas de repositórios excedem rapidamente a janela de contexto. | Escalável: o índice externo armazena todo o acervo e projeta apenas *snippets* ranqueados. |
| **Relação sinal-ruído** | Baixa — conteúdo irrelevante permanece ativo durante toda a sessão. | Alta — somente arquivos e intervalos de linhas pertinentes entram no contexto ativo. |
| **Latência inicial** | Alta devido ao processamento inicial de milhares de tokens de prefixo. | Mínima: o *prompt* base mantém apenas contratos leves de descoberta. |

### 3. Princípios de Software *Local-First* Aplicados a Agentes

Aplicando os sete ideais do paradigma **Local-First Software** formulados por Kleppmann et al. (2019) à infraestrutura de memória para agentes de CLI, o índice arquitetural deve residir primariamente na máquina do engenheiro, e não em um serviço remoto opaco:

* **Latência sub-milissegundo:** consultas lexicais em armazenamento embutido local (SQLite) executam em frações de milissegundo, sem *round-trips* HTTP ou limites de taxa (*rate limits*) de APIs externas.
* **Disponibilidade determinística *offline*:** uma vez sincronizado o estado local, o planejamento assistido funciona integralmente sem conexão à rede.
* **Soberania e segurança dos metadados:** código proprietário, repositórios privados e decisões internas permanecem sob controle exclusivo do sistema de arquivos local, evitando envio indiscriminado de código-fonte para bancos vetoriais gerenciados em nuvem.
* **Autenticação sem dispersão de segredos:** em implementações *local-first* sobre o ecossistema GitHub (como o `github-vault-mcp`), a resolução de credenciais delega à sessão autenticada do ambiente (`gh auth token` em subprocesso), eliminando tokens estáticos duplicados em múltiplos arquivos de configuração de CLIs.

---

## Parte II — Recuperação de Informação para Código: Indexação Lexical (BM25 / FTS5) vs. Busca Vetorial

### 1. Por que Embeddings Densos Falham na Busca Cirúrgica de Engenharia

O paradigma padrão de *Retrieval-Augmented Generation* (RAG) converte trechos arbitrários de texto em vetores densos de alta dimensão para medir similaridade de cosseno. Embora eficaz para prosa em linguagem natural com alta variação sinonímica, a busca puramente vetorial sofre severas distorções quando aplicada a código-fonte e manifestos de arquitetura:

* **Destruição de identificadores exatos:** nomes compostos de pacotes, variáveis de ambiente, chaves YAML (`VAULT_AUTO_SYNC_HOURS`), códigos de erro (`SQLITE_BUSY`), rotas HTTP ou nomes de repositórios (`python-template`) são frequentemente fragmentados em *subwords* sem significado semântico claro no espaço latente.
* **Heurísticas frágeis de *chunking*:** fatiar arquivos de código por contagem fixa de caracteres ou tokens rompe fronteiras sintáticas e dilui a relação entre o título de um módulo, seus metadados e sua implementação.
* **Deriva e custo de índice (*Index Drift*):** manter um banco vetorial sincronizado exige modelos de *embedding* (locais em GPU ou via API remota), gerando latência na reindexação a cada *commit* e risco de dessincronização entre o vetor armazenado e a árvore Git atual.

### 2. Formulação Teórica do Okapi BM25 e Ponderação Multi-Campo

Para acervos pessoais e corporativos de dezenas a milhares de repositórios, a função de ranqueamento probabilístico **Okapi BM25** (Robertson & Zaragoza, 2009), implementada nativamente pelo módulo **SQLite FTS5**, oferece recuperação exata com custo operacional próximo de zero.

Dado um documento $D$ e uma consulta $Q$ composta pelos termos $q_1, q_2, \dots, q_n$, a pontuação BM25 é definida formalmente por:

$$\text{score}(D, Q) = \sum_{i=1}^{n} \text{IDF}(q_i) \cdot \frac{f(q_i, D) \cdot (k_1 + 1)}{f(q_i, D) + k_1 \cdot \left(1 - b + b \cdot \frac{|D|}{\text{avgdl}}\right)}$$

Onde o peso de frequência inversa nos documentos ($\text{IDF}$) penaliza termos ubíquos (como `import` ou `return`) e valoriza identificadores discriminantes:

$$\text{IDF}(q_i) = \ln \left( \frac{N - n(q_i) + 0.5}{n(q_i) + 0.5} + 1 \right)$$

Os parâmetros da equação governam dois comportamentos críticos na indexação de código:

* **Saturação de frequência de termo ($k_1$):** garante que a repetição excessiva de uma palavra em um arquivo longo (por exemplo, dezenas de chamadas de teste repetitivas) produza ganho logaritmicamente decrescente após poucas ocorrências, impedindo que arquivos verbosos sufoquem especificações concisas.
* **Normalização por comprimento ($b \in [0, 1]$):** penaliza documentos muito maiores que o comprimento médio $\text{avgdl}$ do corpus, evitando que arquivos extensos dominem o ranqueamento apenas pelo volume bruto de tokens.
* **Ponderação estrutural por coluna no FTS5:** ao modelar o índice virtual com colunas distintas — `repo_name`, `repo_description`, `repo_topics`, `file_path` e `content` — e aplicar pesos explícitos na função `bm25(files_fts, 10.0, 5.0, 6.0, 4.0, 1.0)`, correspondências em nomes de repositório, tópicos e caminhos estruturais (`README.md`, `pyproject.toml`, `Makefile`) superam menções incidentais no corpo de arquivos de teste. (Por convenção interna do SQLite FTS5, o valor retornado é negativado para permitir ordenação crescente direta via `ORDER BY score`.)

Consultas contendo hífens ou operadores reservados (como `github-vault` ou `python-template`) devem passar por sanitização léxica prévia antes da cláusula `MATCH`, prevenindo interpretações espúrias de negação booleana pelo *parser* do FTS5.

### 3. Quadro Comparativo: Lexical (BM25 / FTS5) vs. Vetorial Denso

| Critério Arquitetural | Indexação Lexical (SQLite FTS5 + BM25) | Busca Vetorial Densa (Embeddings / Vector DB) |
| :--- | :--- | :--- |
| **Precisão em símbolos exatos** | Determinística: localiza nomes de funções, chaves de config, rotas e códigos de erro literalmente. | Aproximada: propensa a falsos positivos por proximidade temática entre símbolos distintos. |
| **Dependências de infraestrutura** | Zero: biblioteca padrão embutida em um único arquivo SQLite local. | Alta: exige servidor vetorial dedicado ou runtime de inferência/API de embeddings. |
| **Latência de consulta e ingestão** | Sub-milissegundo na leitura; ingestão imediata sem inferência neural. | Dezenas a centenas de milissegundos; reindexação custosa por *batch* de embeddings. |
| **Granularidade estrutural** | Suporte nativo a pesos diferenciados por campo (`repo_name`, `file_path`, `content`). | Perda de hierarquia de metadados dentro de *chunks* homogêneos. |
| **Limitação principal** | Não captura paráfrases puras sem interseção léxica (mitigada pela expansão de termos do próprio agente). | Custo de manutenção, sensibilidade ao *chunking* e opacidade de ranqueamento em código. |

---

## Parte III — Arquitetura do Servidor MCP e Sincronização Incremental

### 1. O Protocolo MCP como *Agent-Computer Interface* (ACI)

O **Model Context Protocol (MCP)** padroniza a fronteira de comunicação entre modelos de linguagem e fontes externas de contexto via JSON-RPC sobre transporte local (`stdio`) ou remoto. Projetar um servidor MCP eficaz exige aplicar os princípios de **Agent-Computer Interface (ACI)** e o **Princípio do Menor Privilégio**:

* **Separação entre mutação e leitura:** servidores de memória arquitetural devem expor exclusivamente contratos determinísticos de **leitura (*read-only*)**, isolando a consulta de conhecimento histórico de ferramentas que executam alterações ou abrem *Pull Requests* na plataforma remota.
* **Docstrings como contratos de roteamento:** no protocolo MCP, a descrição de cada ferramenta (`@mcp.tool()`) integra diretamente o espaço de decisão do modelo. Contratos vagos levam o agente a ignorar a memória local ou a disparar buscas redundantes na web; contratos explícitos orientam quando invocar a ferramenta (por exemplo, durante o *plan-mode*).
* **Divulgação progressiva (*Progressive Disclosure*) em três estágios:**
    1. `search_my_repositories(query, ...)`: retorna apenas metadados ranqueados por BM25 e *snippets* curtos com marcadores de correspondência (`snippet(files_fts, ...)`).
    2. `get_project_blueprint(repo_name)`: entrega a árvore limpa de arquivos, o `README.md` e os manifestos principais (`pyproject.toml`, `Makefile`, `package.json`) em uma única chamada enxuta.
    3. `read_repository_file(repo_name, file_path, start_line, end_line)`: executa leitura cirúrgica delimitada por intervalo de linhas apenas nos módulos necessários.

### 2. Topologia do Pipeline Local-First

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    A["Repositórios GitHub e Locais"] -->|"Sync Incremental & Poda"| B["Filtro de Ruído e Hashing de Conteúdo"]
    B -->|"Indexação Multi-Campo"| C["Motor SQLite WAL + FTS5 (BM25 Ponderado)"]
    C -->|"Lifespan Hook Não Bloqueante"| D["Servidor MCP Local (FastMCP / stdio JSON-RPC)"]
    D -->|"1. search_my_repositories (Snippets)"| E["Agentes de CLI (Claude Code / agy)"]
    E -->|"2. get_project_blueprint / read_repository_file"| D
```

### 3. Sincronização Incremental, Poda e Concorrência

Um índice local perde confiabilidade rapidamente se depender de reindexação manual completa ou acumular artefatos obsoletos. A consistência com o estado real dos repositórios apoia-se em quatro mecanismos determinísticos:

1. **Filtragem de ruído pré-ingestão:** *lockfiles* (`uv.lock`, `package-lock.json`), diretórios derivados de compilação ou ambiente (`.venv`, `node_modules`, `dist`, `__pycache__`) e binários ou arquivos acima de um limiar rígido (ex.: $150\text{ KB}$) são descartados antes da escrita no banco, preservando a qualidade estatística do $\text{IDF}$.
2. **Detecção incremental idempotente:** a sincronização compara marcadores de versão do repositório (`pushed_at`, SHA do *commit* ou *hash* de conteúdo dos arquivos). Repositórios e arquivos inalterados são ignorados em $O(1)$, evitando transferência de rede e reescrita de índice.
3. **Coleta de lixo e poda (*Pruning*):** a cada varredura completa da conta, repositórios presentes no armazenamento local que não constam mais na origem remota têm suas linhas e entradas virtuais FTS5 removidas atomicamente, evitando referências fantasmas.
4. **Atualização assíncrona em *background* com SQLite WAL:** no gancho de ciclo de vida (*lifespan hook*) do servidor MCP, a verificação de expiração da janela de sincronização dispara uma tarefa assíncrona sem bloquear a inicialização do canal `stdio`. O SQLite opera em modo *Write-Ahead Logging* (`PRAGMA journal_mode=WAL`) combinado a `busy_timeout` e trava explícita de sincronização, permitindo leituras concorrentes de múltiplas sessões de CLI enquanto uma atualização escreve em segundo plano.

---

## Parte IV — Antipadrões de Memória Agêntica e Governança de Contexto

### 1. Antipadrões Recorrentes em Sistemas de Memória para CLIs

Quando equipes acoplam repositórios externos a agentes de código sem disciplina de recuperação e orçamento de tokens, três antipadrões comprometem a qualidade do raciocínio:

* **Entupimento de Contexto (*Context Stuffing*):** configurar ferramentas ou scripts que retornam árvores de diretórios inteiras ou arquivos completos sem paginação. Mesmo que caiba na janela nominal do modelo, o excesso de tokens dispara *context rot* e degrada a aderência às restrições arquiteturais do problema atual.
* **Deriva Semântica Ilimitada (*Unbounded Semantic Drift*):** manter caches ou índices vetoriais sem política de invalidação por *commit*, poda de arquivos deletados ou filtragem de ruído. O agente passa a reproduzir padrões descontinuados ou a citar arquivos que não existem mais na árvore Git.
* **Laços Tagarelas de Ferramentas (*Chatty Tool Loops*):** reutilizar um servidor MCP desenhado para operações CRUD remotas (como abrir *issues* ou consultar arquivos individuais via REST/GraphQL) para descoberta arquitetural. Sem busca transversal local, o agente consome dezenas de chamadas sequenciais de `find`/`grep` ou requisições HTTP cegas, elevando a latência da sessão para dezenas de segundos antes mesmo de formular um plano.

### 2. Regras Operacionais de Governança de Contexto

* **Separar invariantes arquiteturais de detalhes voláteis:** priorizar no ranqueamento e nos *blueprints* documentos que cristalizam decisões estáveis (`README.md`, registros ADR, `pyproject.toml`, `Makefile`, contratos de *schema*), mantendo a leitura de implementações detalhadas restrita à terceira etapa sob demanda (`start_line`–`end_line`).
* **Tratar o orçamento de contexto como recurso escasso de engenharia:** toda ferramenta exposta ao agente deve responder com o menor artefato estrutural capaz de orientar a próxima decisão — nunca com despejos integrais não solicitados.
* **Manter a fronteira de leitura determinística e auditável:** filtros de exclusão, limites de tamanho por resposta, sanitização de consultas e pesos BM25 pertencem à camada determinística de infraestrutura, não à boa vontade do *prompt*.

---

## Referências e Leituras Recomendadas

### Arquitetura Local-First, Recuperação de Informação e Contexto

* **KLEPPMANN, Martin et al.** *Local-First Software: You Own Your Data, in spite of the Cloud*. Proceedings of the 2019 ACM SIGPLAN International Symposium on New Ideas, New Paradigms, and Reflections on Programming and Software (Onward! 2019), p. 154–178, 2019. *(Formulação dos sete ideais de software local-first e propriedade soberana de dados).*
* **ROBERTSON, Stephen; ZARAGOZA, Hugo.** *The Probabilistic Relevance Framework: BM25 and Beyond*. Foundations and Trends in Information Retrieval, v. 3, n. 4, p. 333–389, 2009. *(Referência formal sobre a função Okapi BM25, saturação de frequência de termos e extensão para campos ponderados).*
* **LIU, Nelson F. et al.** *Lost in the Middle: How Language Models Use Long Contexts*. Transactions of the Association for Computational Linguistics (TACL), v. 12, p. 157–173, 2024. *(Evidência empírica da degradação posicional de atenção em janelas longas).*

### Protocolo MCP e Design de Interfaces para Agentes (ACI)

* **ANTHROPIC.** *Model Context Protocol (MCP) Specification*. Disponível em: [https://modelcontextprotocol.io/](https://modelcontextprotocol.io/).
* **ANTHROPIC.** *Building Effective Agents*. Anthropic Engineering, dez. 2024. Disponível em: [https://www.anthropic.com/engineering/building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents). *(Fundamentos de Agent-Computer Interface — ACI — e desenho de contratos de ferramentas).*

### Implementação de Referência e Pergaminhos Relacionados

* **CARVALHO, Caio.** *github-vault-mcp: Local-First MCP Server with SQLite FTS5 & FastMCP*. Disponível em: [https://github.com/carvalhocaio/github-vault-mcp](https://github.com/carvalhocaio/github-vault-mcp).
* **CARVALHO, Caio.** *Modernização de Legados com IA — Escala de Segurança L0 a L4 e Skills Híbridas*. Densho, 2026. Disponível em: [Modernização de Legados com IA](../ai-agents/legacy-modernization-with-ai.md).
* **CARVALHO, Caio.** *Qualidade de Oráculos de Teste, AST e Mutation Testing*. Densho, 2026. Disponível em: [Qualidade de Oráculos de Teste, AST e Mutation Testing](../software-engineering/test-oracle-quality-and-mutation-testing.md).
* **CARVALHO, Caio.** *Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis*. Densho, 2026. Disponível em: [Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](../ai-agents/zero-trust-agent-triage-and-boundaries.md).
* **CARVALHO, Caio.** *Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching*. Densho, 2026. Disponível em: [Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching](../architecture/context-engineering-and-virtual-memory.md).
* **CARVALHO, Caio.** *Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound*. Densho, 2026. Disponível em: [Concorrência Moderna em Python: Event Loop, Structured Concurrency e Isolamento CPU-Bound](../software-engineering/modern-python-concurrency.md).
* **CARVALHO, Caio.** *Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox*. Densho, 2026. Disponível em: [Confiabilidade em Filas Distribuídas, Idempotência e Transactional Outbox](../architecture/distributed-queues-idempotency-and-outbox.md).
