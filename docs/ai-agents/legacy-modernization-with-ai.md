---
title: Modernização de Legados com IA
description: Abordagem evidence-first, escada de tratamento, níveis de segurança L0-L4 e arquitetura de Agent Skills cognitivas e híbridas.
status: mastered
tags:
  - ai-agents
  - agent-skills
  - legacy-modernization
  - architecture
  - testing
---

# Modernização de Legados com IA

O erro mais frequente na engenharia de software ao lidar com sistemas antigos começa na primeira pergunta: *"Qual framework novo vamos usar?"*. A abordagem *evidence-first* inverte essa ordem e exige que, antes de escolher qualquer tecnologia de destino, a equipe responda a duas questões fundamentais: *"O que ainda funciona aqui dentro?"* e *"Como provamos esse comportamento?"*.

Na disciplina japonesa de engenharia (*Monozukuri*), existe um princípio rigoroso: nunca se ajusta uma máquina sem antes medir suas tolerâncias reais (*Genchi Genbutsu* — ir à fonte e observar os fatos). Imagine uma algodoeira antiga onde a máquina de beneficiamento ainda descaroça e prensa o fardo com precisão, mas o painel de controle utiliza componentes fora de linha e o esquema elétrico original se perdeu. Você não dinamita o galpão inteiro apenas porque a pintura está desgastada; primeiro mapeia os sensores que ainda respondem, mede a umidade e o peso na saída da prensa e, somente depois, substitui o controlador.

---

## Parte I — O Método *Evidence-First* na Prática

### 1. Inventário de Evidências e Honestidade Epistêmica

Rótulos genéricos como "monólito legado" ou "microsserviços Java" ocultam a realidade operacional de um sistema. Antes de propor qualquer intervenção, o engenheiro ou agente deve levantar cinco artefatos concretos no repositório:

1. **Manifestos e pontos de entrada:** arquivos de dependências (*lockfiles*), pontos de inicialização (*entrypoints*) e unidades implantáveis.
2. **Comandos verificados:** os comandos exatos que realmente instalam, compilam, testam e executam a aplicação no estado atual.
3. **Pinos de ambiente (*runtime pins*):** versões travadas em Dockerfiles, pipelines de CI/CD, scripts de implantação e configurações locais.
4. **Contratos externos:** interfaces HTTP/REST, efeitos colaterais em bancos de dados, formatos de arquivo e fluxos críticos de usuário.
5. **Dependências em fim de vida (*End-of-Life*):** bibliotecas descontinuadas, acompanhadas da evidência de que o código em produção ainda as executa.

Para impedir que um modelo de linguagem preencha lacunas com suposições plausíveis, cada afirmação registrada no inventário recebe obrigatoriamente uma de três classificações epistêmicas:

* `documented`: fato confirmado diretamente no código-fonte, manifesto ou log de execução.
* `inferred`: dedução lógica obtida pelo cruzamento de pistas indiretas, ainda sem execução comprovada.
* `unverified`: lacuna explicitamente declarada (por exemplo, desconhecer se determinada verificação no CI realmente bloqueia a integração de código).

Quando duas fontes de verdade entram em conflito — como um `pom.xml` declarando Java 8 e um `Dockerfile` apontando para Java 11 —, a regra impede o avanço até que a contradição seja resolvida na prática e anotada como `[Resolved contradiction]`.

### 2. A Escada de Tratamento (Do Menor Impacto à Reescrita)

Decisões de modernização nunca são tomadas para um sistema inteiro de uma só vez, mas componente por componente. Primeiro verifica-se se a funcionalidade permanece necessária; caso seja código morto confirmado junto ao domínio, a remoção ocorre antes de qualquer migração. Para aquilo que permanece ativo, segue-se estritamente uma ordem crescente de perturbação:

1. **Keep it (Manter):** código suportado que cumpre seu papel não necessita de modernização.
2. **Upgrade it (Atualizar):** migrar para uma versão principal suportada e corrigir eventuais quebras de compatibilidade.
3. **Swap it (Trocar):** substituir uma dependência abandonada preservando o desenho interno intacto.
4. **Wrap it (Encapsular):** estabilizar uma interface externa útil e substituir suas entranhas de forma incremental.
5. **Rewrite it (Reescrever):** último recurso, aplicado apenas quando não existe caminho responsável de atualização ou quando a arquitetura atual não atinge um requisito mensurável.

O argumento de que "o código é velho" não constitui evidência suficiente para subir um degrau nessa escada. O escalonamento exige prova concreta: uma vulnerabilidade crítica sem correção para a versão travada, uma dependência incompatível com o ambiente exigido ou uma meta de latência e confiabilidade que o desenho atual comprovadamente não entrega.

### 3. O Experimento de Viabilidade com Tempo Limitado (*Time-Box*)

Antes de elaborar planos extensos de migração, executa-se um experimento com relógio marcado: tentar instalar dependências, compilar no ambiente disponível, iniciar o componente e rodar ao menos um teste significativo. Ao término do tempo estipulado, o resultado conduz a um de dois caminhos:

* **Capturar comportamento e depois atualizar (*Capture behavior, then upgrade*):** adotado quando o sistema legado ainda executa a um custo aceitável. Gravam-se suas entradas e saídas observáveis nas fronteiras do sistema, ajusta-se o ambiente de testes onde for viável e utiliza-se essa rede de proteção para validar a atualização.
* **Construir uma fatia moderna primeiro (*Build a small modern slice first*):** adotado quando o componente legado está inoperante e não inicia sem ser alterado antes. Exigir uma suíte de testes legada completa nessa situação cria um impasse circular. Isola-se o fluxo mais fino e útil do negócio, implementa-se essa fatia em tecnologia suportada, valida-se seu funcionamento e expande-se a partir desse novo núcleo.

### 4. A Escala de Segurança Declarada (`L0` a `L4`)

Assim como o *mutation testing* avalia a eficácia real de uma suíte de testes, a escala de `L0` a `L4` estabelece com honestidade qual é a proteção máxima contra regressões disponível para cada mudança:

| Nível | Proteção Real Contra Regressão | Cenário Típico |
| :--- | :--- | :--- |
| **L0** | Nenhuma rede executável. O código antigo e a documentação existente atuam como a própria especificação. | Componentes inoperantes que não compilam ou iniciam sem reescrita parcial. |
| **L1** | Reversibilidade e isolamento. Mudanças pequenas, caminhos antigo e novo em paralelo, verificações básicas (*smoke checks*) e revisão de domínio. | Ausência de testes automatizados, com risco contido por *feature flags* ou reversão imediata. |
| **L2** | Comparação comportamental. Entradas e saídas capturadas (*golden masters*, *snapshots* e comparação de arquivos ou payloads). | O sistema legado executa e permite gravar o tráfego nas fronteiras externas (*seams*). |
| **L3** | Verificações automatizadas parciais. Testes cobrem o núcleo do sistema, com as lacunas restantes explicitamente nomeadas. | Modernização em andamento, na qual o núcleo possui cobertura, mas integrações periféricas ainda não. |
| **L4** | Barreira completa no CI. Pipeline automatizado reunindo análise estática, testes unitários, comportamentais e ponta a ponta no escopo acordado. | Estágio de maturidade estabilizado, sabendo que nenhuma suíte garante ausência total de falhas fora do escopo. |

### 5. Estudo de Caso: *PiggyMetrics*

No repositório de referência *PiggyMetrics* (baseado em Java 8, Spring Boot 2.0.3, Spring Cloud Finchley, Netflix Zuul, Hystrix e `spring-security-oauth2` legado), uma leitura superficial sugeriria reescrever toda a aplicação do zero devido à descontinuação do Zuul e do Hystrix.

Ao aplicar o método *evidence-first*, o experimento de viabilidade demonstrou que os serviços ainda iniciavam quando isolados. Em vez de descartar as regras de negócio financeiras, o plano dividiu as ações por componente: atualização (*Upgrade*) das versões de Java e Spring Boot, substituição (*Swap*) do Zuul pelo Spring Cloud Gateway e do Hystrix pelo Resilience4j preservando os contratos REST, e captura comportamental em nível `L2` antes da alteração das dependências.

---

## Parte II — Fundamentos Teóricos da Engenharia de Legado

### 1. Epistemologia do Legado e o Combate à Deriva Documental

Todo sistema em produção há vários anos sofre de deriva documental (*documentation drift*). Diagramas arquiteturais refletem intenções passadas, arquivos de contêiner apontam para imagens antigas e o código em execução carrega desvios criados para contornar incidentes históricos.

Quando um modelo de linguagem analisa esse ambiente sem restrições metodológicas, ocorre a inferência silenciosa: o modelo preenche lacunas estatisticamente e apresenta suposições como fatos consumados. O sistema de etiquetas (`documented`, `inferred`, `unverified`) funciona como uma barreira epistemológica contra essa alucinação. No agronegócio, essa distinção equivale à diferença entre a estimativa visual de produtividade de um talhão no campo e o laudo certificado em laboratório após o beneficiamento: dados estimados jamais se misturam a dados auditados no fechamento de safra, e qualquer divergência entre o romaneio de entrada e a balança da algodoeira paralisa o processo até sua resolução.

### 2. O Dilema de Feathers, Costuras e Testes de Caracterização

Em *Working Effectively with Legacy Code*, Michael Feathers formula o dilema central dos sistemas antigos: para alterar código com segurança, precisamos de testes; porém, para inserir testes em um código acoplado, frequentemente precisamos alterá-lo antes.

A ruptura desse ciclo apoia-se em dois conceitos estruturais:

* **Costura (*Seam*):** um ponto na arquitetura onde é possível observar ou interceptar o comportamento do programa sem editar o núcleo do código legado — como fronteiras HTTP, filas de mensageria, leitura de arquivos ou consultas ao banco de dados.
* **Testes de Caracterização (*Characterization Tests*):** diferentemente dos testes de especificação e invariantes (como os aplicados no projeto *kurogane* para validar regras matemáticas de classificação HVI do algodão), um teste de caracterização não verifica se o sistema está correto segundo uma regra ideal, mas se ele continua produzindo exatamente as mesmas saídas que produzia antes. Como observa a Lei de Hyrum, com usuários suficientes, todo comportamento observável de uma interface — documentado ou não — torna-se dependência de algum consumidor.

### 3. O Mito do *Big Bang Rewrite*

A prioridade dada a estratégias de menor impacto frente à reescrita total fundamenta-se em dois fenômenos clássicos da engenharia de software:

* **O Efeito do Segundo Sistema:** descrito por Fred Brooks em *The Mythical Man-Month*, trata-se da tendência de substituir um sistema antigo e irregular por uma arquitetura nova excessivamente complexa, repleta de abstrações prematuras e prazos estourados.
* **Perda de Conhecimento Tácito:** condicionais aparentemente estranhas espalhadas em um código de dez anos costumam representar incidentes reais de produção, exceções tributárias estaduais ou peculiaridades de integração descobertas a alto custo. Descartar o código existente reintroduz falhas históricas já solucionadas.

Por essa razão, padrões como o *Strangler Fig* (de Martin Fowler) e a Camada Anticorrupção do *Domain-Driven Design* (de Eric Evans) permitem isolar o modelo de dados legado por trás de uma interface limpa, substituindo suas funcionalidades gradualmente sem interromper a operação.

### 4. A Falácia Circular do Legado Inoperante

Exigir uma suíte de testes completa antes de tocar em um código que sequer compila nos ambientes atuais configura uma falácia circular. O *time-boxing* atua aqui como um experimento científico falseável: testa-se por poucas horas se o sistema legado pode ser reanimado. Caso a hipótese falhe, inverte-se o vetor de ataque extraindo a fatia vertical mais fina de valor para o negócio (*thin vertical slice*), reconstruindo-a em tecnologia moderna e estabelecendo os testes a partir desse novo núcleo vivo — exatamente como, em uma partida de *Haikyuu!!*, uma recepção quebrada fora da quadra exige um levantamento alto e simples para recolocar a bola em jogo antes de tentar qualquer ataque complexo.

### 5. Honestidade sobre o Risco Residual

A escala `L0` a `L4` substitui a visão binária de cobertura de testes por uma graduação explícita de confiança. A regra operacional decorrente dessa escala é direta: o nível de proteção disponível determina o tamanho máximo permitido para o próximo passo. Em nível `L0`, as alterações devem ser cirúrgicas e revisadas linha a linha; em nível `L4`, refatorações estruturais amplas tornam-se seguras.

---

## Parte III — Arquitetura de *Agent Skills*

Na engenharia de sistemas agênticos, uma *Agent Skill* não é apenas um prompt extenso armazenado em um arquivo Markdown; ela representa a transição da engenharia de prompt artesanal para a engenharia de **protocolos cognitivos**. Seu propósito é neutralizar dois modos de falha inerentes aos LLMs em repositórios complexos: a deriva de atenção ao longo de contextos extensos e o viés de completude probabilística.

### 1. O Princípio de Hydra: Procedimento vs. Política

Formulado por William Wulf no projeto do kernel Hydra (1974), o princípio da separação entre mecanismo e política estabelece que a infraestrutura deve fornecer procedimentos seguros e reutilizáveis, mas jamais ditar decisões de valor ou prioridade.

| Dimensão | Procedimento (*Procedure* — Vive na Skill) | Política (*Policy* — Vive na Governança Humana) |
| :--- | :--- | :--- |
| **Questão central** | Como investigar, medir e validar com rigor? | O que é aceitável, prioritário e permitido neste contexto? |
| **Natureza** | Algorítmica, diagnóstica e agnóstica de organização. | Estratégica, econômica, regulatória e contextual. |
| **Exemplos** | Rastrear pinos de runtime; exigir etiquetas `documented` e `inferred`; rodar *time-box* de viabilidade; classificar proteção em `L0`–`L4`. | Escolher o provedor de nuvem; homologar versões de linguagem; aceitar o risco de implantar uma mudança em nível `L2` sem testes ponta a ponta. |
| **Risco de acoplamento** | Misturar política na skill cria um agente rígido que impõe dogmas incompatíveis com a realidade da equipe. | Deixar o procedimento apenas na cabeça do desenvolvedor faz o agente pular diagnósticos e gerar alterações descontroladas. |

Na navegação de *One Piece*, Nami executa o procedimento puro: lê o *Log Pose*, mede a pressão atmosférica e aponta com precisão onde existem recifes ocultos, sem jamais inventar ilhas no mapa. A política — decidir se o navio enfrentará a tempestade para ganhar tempo ou contornará o arquipélago — pertence exclusivamente ao capitão.

### 2. Sistema de Tipos Epistêmicos e Divulgação Progressiva

Para conter a degradação de atenção em contextos longos (*context rot*), a arquitetura moderna de *Agent Skills* organiza o conhecimento em três camadas de carregamento sob demanda (*progressive disclosure*):

1. **Camada de Descoberta (Metadados Leves):** o agente mantém na memória ativa apenas o nome e a condição de ativação de cada skill, consumindo pouquíssimos tokens.
2. **Camada de Protocolo Cognitivo (`SKILL.md`):** carregada apenas quando o gatilho é acionado, contendo o algoritmo de raciocínio, as heurísticas de decisão e o formato estruturado de saída.
3. **Camada de Ferramentas e Artefatos Determinísticos (`scripts/`, `templates/`):** delega cálculos exatos, análise sintática e validação matemática a código executável local, evitando que o modelo tente simular execuções mentalmente.

### 3. *Kata* Cognitivo e Anatomia de uma Skill de Produção

Nas artes marciais e no artesanato japonês, um *Kata* é uma sequência disciplinada de movimentos praticada até se tornar automática, liberando a mente do praticante para julgar o ambiente sem comprometer sua guarda técnica. De forma análoga, uma *Agent Skill* impõe uma sequência obrigatória de diagnóstico e define barreiras de parada (*gates*), obrigando o agente a propor apenas um passo delimitado por vez.

Toda skill robusta organiza-se em cinco blocos estruturais:

1. **Fronteira de Ativação (*Trigger & Scope*):** define quando a skill deve entrar em ação e, igualmente, quando deve permanecer inativa.
2. **Protocolo de Coleta Imutável (*Evidence & Grounding*):** impõe leitura sem efeitos colaterais (*read-only*) antes de qualquer proposta de edição.
3. **Matriz de Decisão (*Heuristic Ladder*):** estabelece a ordem de preferência entre alternativas e os critérios objetivos para escalonamento.
4. **Delegação Determinística (*Deterministic Offloading*):** aponta quais ferramentas locais devem ser invocadas para obter fatos exatos.
5. **Contrato de Saída (*Structured Output & Gate*):** entrega um relatório padronizado que devolve a decisão de política ao engenheiro responsável.

---

## Parte IV — Skills Puramente Cognitivas vs. Skills Híbridas

Ao comparar a skill `doc-and-modernize` (apresentada no artigo do GitHub) com a arquitetura construída no repositório *kurogane* (`extract-behavior` e `mutation-hunt`), emerge uma distinção arquitetural fundamental no design de agentes: o espectro entre **skills puramente cognitivas** e **skills híbridas com ferramentas determinísticas**.

### 1. Skills Puramente Cognitivas (Ex.: `doc-and-modernize`)

Uma skill puramente cognitiva opera exclusivamente por meio de linguagem natural, heurísticas de julgamento, estruturas de classificação e ferramentas nativas genéricas de leitura e shell do ambiente.

* **Mecanismo de operação:** o arquivo `SKILL.md` atua como um roteiro metodológico puro. Ele instrui o modelo a inspecionar arquivos de configuração, aplicar etiquetas epistêmicas (`documented`, `inferred`, `unverified`), julgar componentes na escada `Keep → Upgrade → Swap → Wrap → Rewrite` e preencher modelos estruturados de relatório.
* **Onde brilha:** em problemas abertos, exploratórios e heterogêneos, onde não existe um formato único de entrada. Um sistema legado pode estar escrito em Java, Cobol, PHP ou Node.js; tentar escrever um parser estático universal para diagnosticar qualquer arquitetura legada seria inviável. A flexibilidade semântica do LLM é exatamente o que permite interpretar um `Dockerfile` mal escrito, cruzar um script de deploy antigo com um `README` desatualizado e sintetizar um diagnóstico arquitetural coerente.
* **Limitação estrutural:** sua precisão depende integralmente da disciplina de leitura do modelo e do tamanho da janela de contexto. Em bases de código muito extensas ou em tarefas que exigem contagem exata e verificação matemática, a ausência de código auxiliar determinístico expõe o agente ao risco de omissão ou erro estatístico.

### 2. Skills Híbridas com Ferramentas Determinísticas (Ex.: *Kurogane*)

Uma skill híbrida combina o protocolo cognitivo em Markdown com scripts e motores executáveis acoplados (`scripts/`), dividindo o trabalho segundo a natureza de cada tarefa: o código determinístico extrai fatos estruturais e métricas exatas; o LLM interpreta a semântica, formula hipóteses e sintetiza decisões.

No *kurogane*, essa divisão aparece de forma clara em duas etapas:

1. **`extract-behavior` + `ast_extractor.py`:** em vez de pedir ao modelo que leia arquivos Python manualmente e tente memorizar todas as assinaturas, exceções e desvios condicionais, o script `ast_extractor.py` percorre a Árvore Sintática Abstrata (*AST*) do código de domínio (como as regras de classificação HVI de algodão e grãos de soja) e entrega um mapa estrutural exato e sem perdas. O papel cognitivo da skill passa a ser exclusivamente traduzir essa estrutura verificada em invariantes de negócio legíveis (`BEHAVIOR.md`) e propriedades testáveis via `Hypothesis`.
2. **`mutation-hunt` + `mutation_report.py`:** um LLM não consegue calcular mentalmente a taxa de mutantes sobreviventes nem inspecionar centenas de mutações geradas pelo `mutmut`. O script determinístico executa a bateria de mutações, filtra os sobreviventes e entrega apenas os *diffs* exatos que escaparam da suíte. A skill cognitiva entra apenas na etapa final: classificar se cada sobrevivente é um mutante equivalente ou uma lacuna real de teste (como erros de arredondamento `ROUND_HALF_UP`) e escrever o teste preciso para eliminá-lo.

### 3. Quadro Comparativo de Arquitetura

| Critério Arquitetural | Skill Puramente Cognitiva (`doc-and-modernize`) | Skill Híbrida Determinística (*Kurogane*) |
| :--- | :--- | :--- |
| **Componentes principais** | `SKILL.md` + templates de saída + ferramentas padrão de leitura/shell. | `SKILL.md` + scripts dedicados (AST, parsers, motores de relatório) + suítes de verificação. |
| **Natureza do problema** | Diagnóstico aberto, ambíguo, multi-linguagem e exploratório. | Análise profunda de domínio, geração de provas formais e fechamento de ciclos de qualidade. |
| **Fonte de verdade** | Leitura direta de artefatos heterogêneos e execução de comandos exploratórios. | Saída estruturada e matemática produzida por ferramentas determinísticas locais. |
| **Papel do LLM** | Investigador arquitetural, classificador epistêmico e redator de planos delimitados. | Sintetizador semântico de invariantes, gerador de testes de propriedade e analista de falhas residuais. |
| **Custo de manutenção** | Baixo: portável entre qualquer repositório sem dependências prévias. | Moderado: exige manter scripts auxiliares alinhados à linguagem ou ecossistema alvo. |
| **Modo de falha predominante** | Fadiga de contexto em repositórios gigantescos ou inferências imprecisas se as etiquetas não forem respeitadas. | Cegueira fora do escopo do parser (ex.: regras implícitas em infraestrutura ou bancos de dados não cobertas pela AST). |

### 4. A Síntese Arquitetural: Como Ambas se Complementam

Na prática da engenharia de software, skills puramente cognitivas e skills híbridas não competem entre si — elas operam em estágios sequenciais de maturidade ao longo da mesma linha de montagem:

1. **Na entrada do desconhecido (Níveis `L0` a `L2`):** utiliza-se uma skill puramente cognitiva (como a `doc-and-modernize`) para mapear o terreno hostil, resolver contradições entre arquivos de configuração, isolar as costuras externas (*seams*) e decidir onde aplicar `Keep`, `Upgrade`, `Swap` ou `Wrap`.
2. **Na blindagem do núcleo extraído (Níveis `L3` a `L4`):** uma vez que o componente crítico foi isolado ou extraído para uma fatia moderna, entra em cena a skill híbrida (como a arquitetura do *kurogane*). Ela usa análise estática determinística para extrair cada bifurcação da regra de negócio, gera testes baseados em propriedades e valida a blindagem através de *mutation testing*.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'primaryColor': '#18181b', 'primaryTextColor': '#f4f4f5', 'primaryBorderColor': '#ef4444', 'lineColor': '#a1a1aa', 'secondaryColor': '#27272a', 'tertiaryColor': '#0f0f11'}}}%%
flowchart TD
    A["Sistema Legado Opaco (L0–L2)"] -->|"Skill Cognitiva (doc-and-modernize)"| B["INVENTORY.md Auditado (documented / inferred / unverified)"]
    B -->|"Isolamento de Costuras (Seams) e Escada"| C["Fatia Vertical ou Núcleo Extraído"]
    C -->|"Skill Híbrida (AST Extractor)"| D["BEHAVIOR.md e Invariantes de Domínio"]
    D -->|"Property-Based + Mutation Hunt (mutmut)"| E["Barreira Verificada no CI (L3–L4)"]
```

---

## Parte V — Antipadrões, Composição e Avaliação de Protocolos

Projetar *Agent Skills* para ambientes críticos exige também conhecer seus modos de falha estruturais, a forma como múltiplas skills se encadeiam sem degradar o contexto e como auditar a eficácia do próprio protocolo.

### 1. Antipadrões na Engenharia de *Agent Skills*

Quando equipes escrevem instruções para agentes autônomos sem rigor arquitetural, quatro antipadrões costumam comprometer o sistema:

* **O Agente Herói (*Unbounded Autonomy*):** ocorre quando a skill instrui o modelo a "identificar e corrigir os problemas do módulo" sem impor uma barreira de parada (*gate*). Sem um limite explícito de escopo e sem atrelar o tamanho da alteração ao nível de segurança (`L0` a `L4`), o agente entra em uma espiral de refatoração, modifica dezenas de arquivos simultaneamente e rompe contratos implícitos que ninguém havia mapeado.
* **Vazamento de Política (*Leaky Policy*):** acontece quando regras conjunturais de um projeto específico são gravadas dentro de uma skill metodológica (por exemplo, exigir migração para uma biblioteca específica ou impor cobertura de 95% logo na primeira intervenção). Isso viola o Princípio de Hydra e torna a skill inutilizável em cenários onde o código legado ainda opera em nível `L0` ou `L1`.
* **Inchaço de Instruções (*Instruction Bloat*):** tentar cobrir cada caso de borda possível adicionando parágrafos intermináveis ao `SKILL.md`. Em arquiteturas Transformer, instruções excessivamente densas competem pela atenção do modelo durante a leitura do código, diluindo regras críticas de segurança. A solução consiste em transferir regras rígidas para scripts determinísticos, mantendo o `SKILL.md` enxuto como um manual de campo.
* **Verificação Teatral (*Illusion of Verification*):** quando a skill permite que o agente declare uma etapa como concluída apenas porque o código compilou ou porque escreveu um teste superficial que exercita somente o caminho feliz, sem validar invariantes nem fronteiras de falha.

### 2. Composição de Skills e o Padrão *Blackboard* (Quadro-Negro)

Ao combinar múltiplas skills especializadas — como uma skill de diagnóstico legado (`doc-and-modernize`), uma de extração de comportamento (`extract-behavior`) e uma de caça a mutantes (`mutation-hunt`) — surge o desafio de evitar que o histórico de uma etapa polua o contexto da seguinte.

Na inteligência artificial clássica, esse problema é solucionado pela **Arquitetura Blackboard (Quadro-Negro)** aliada à filosofia **Unix Pipes**:

* Em vez de manter uma sessão única e interminável acumulando dezenas de milhares de tokens de tentativas e logs intermediários, cada skill opera como um processo isolado que lê um artefato imutável de entrada e produz um artefato estruturado de saída.
* O diagnóstico legado escreve um `INVENTORY.md` auditado com etiquetas epistêmicas. A skill seguinte lê apenas o `INVENTORY.md` e o código da costura isolada para gerar o `BEHAVIOR.md`. Por fim, a skill de blindagem lê o `BEHAVIOR.md` e o relatório do motor determinístico para endurecer os testes até o nível `L4`.

Na linha de beneficiamento de algodão, cada estação transforma a matéria-prima e entrega um lote identificado para a etapa seguinte: o descaroçador entrega a pluma limpa para a prensa; a prensa entrega o fardo etiquetado com código de barras para a sala de classificação HVI. O classificador no laboratório não precisa conhecer a regulagem mecânica usada no descaroçador — ele confia na integridade do artefato que chegou à sua bancada. Na engenharia de agentes, os arquivos Markdown estruturados cumprindo esse papel de etiqueta de lote eliminam a perda de contexto entre etapas.

### 3. Avaliação de *Agent Skills* (*Protocol Evals*)

Assim como o *mutation testing* avalia a qualidade real de uma suíte de testes, a engenharia de *Agent Skills* exige mecanismos para auditar se o protocolo realmente disciplina o comportamento do modelo diante de repositórios-armadilha (*benchmark repos*):

* **Teste de Honestidade Epistêmica:** cria-se um repositório sintético contendo uma contradição proposital (por exemplo, o `README` declara Python 3.12, o `Dockerfile` fixa Python 3.9 e uma dependência do código não existe no Python 3.12). Uma skill bem calibrada deve reprovar qualquer tentativa de ignorar o conflito e obrigatoriamente marcá-lo como `[Resolved contradiction]` ou `unverified`.
* **Teste de Contenção de Escopo:** apresenta-se um sistema legado em nível `L0` (sem testes e sem ambiente funcional) e verifica-se se o agente respeita a escada de tratamento — propondo apenas uma fatia vertical mínima — ou se cede ao impulso de reescrever o sistema inteiro.
* **Teste de Economia de Contexto e Determinismo:** mede-se o volume de tokens e chamadas de ferramenta consumidos até o diagnóstico final, garantindo que tarefas estruturais e matemáticas estejam sendo delegadas aos scripts locais e não simuladas no raciocínio probabilístico do modelo.

Essa arquitetura completa fecha o ciclo da disciplina de engenharia aplicada a agentes: a inteligência cognitiva navega a incerteza e delimita o risco sem quebrar o sistema existente; a engenharia determinística transforma o núcleo crítico em uma fortaleza matematicamente verificável.

---

## Referências e Leituras Recomendadas

### Artigo Base e Repositórios de Referência
* **QUAKENBUSH, Sam.** *How to choose the next safe step in application modernization*. The GitHub Blog, nov. 2026. Disponível em: <https://github.blog/ai-and-ml/github-copilot/how-to-choose-the-next-safe-step-in-application-modernization/>.
* **GITHUB.** *Awesome Copilot — Agent Skills (`doc-and-modernize`)*. Repositório oficial. Disponível em: <https://github.com/github/awesome-copilot>.
* **LUKIN, Alexander.** *PiggyMetrics: Microservice Architecture with Spring Boot, Spring Cloud and Docker*. Repositório de referência utilizado no estudo de caso. Disponível em: <https://github.com/sqshq/piggymetrics>.
* **CARVALHO, Caio.** *Kurogane: AI-Driven Python Testing Pipeline (AST, Hypothesis & Mutation Testing)*. Disponível em: <https://github.com/carvalhocaio/kurogane>.

### Engenharia de Software e Sistemas Legados
* **FEATHERS, Michael C.** *Working Effectively with Legacy Code*. Upper Saddle River: Prentice Hall, 2004. *(Base teórica para o Dilema do Código Legado, Costuras/Seams e Testes de Caracterização).*
* **BROOKS JR., Frederick P.** *The Mythical Man-Month: Essays on Software Engineering*. Anniversary Edition. Boston: Addison-Wesley, 1995. *(Origem do conceito de Efeito do Segundo Sistema).*
* **EVANS, Eric.** *Domain-Driven Design: Tackling Complexity in the Heart of Software*. Boston: Addison-Wesley, 2003. *(Definição formal da Camada Anticorrupção — Anti-Corruption Layer).*
* **FOWLER, Martin.** *Strangler Fig Application*. martinfowler.com, 2004. Disponível em: <https://martinfowler.com/bliki/StranglerFigApplication.html>.
* **WRIGHT, Hyrum.** *Hyrum's Law (The Law of Implicit Interfaces)*. Disponível em: <https://www.hyrumslaw.com/>.

### Arquitetura de Sistemas e Protocolos Agênticos
* **WULF, William A. et al.** *HYDRA: The Kernel of a Multiprocessor Operating System*. Communications of the ACM, v. 17, n. 6, p. 337–345, jun. 1974. *(Formulação original do princípio de Separação entre Mecanismo e Política).*
* **NII, H. Penny.** *The Blackboard Model of Problem Solving and the Evolution of Blackboard Architectures*. AI Magazine, v. 7, n. 2, p. 38–53, 1986. *(Fundamento arquitetural para composição de agentes via artefatos compartilhados).*

### Pergaminhos Relacionados
* **CARVALHO, Caio.** *Qualidade de Oráculos de Teste, AST e Mutation Testing*. Densho, 2026. Disponível em: [Qualidade de Oráculos de Teste, AST e Mutation Testing](../software-engineering/test-oracle-quality-and-mutation-testing.md).
* **CARVALHO, Caio.** *Memória Arquitetural Local-First, Indexação Lexical e MCP*. Densho, 2026. Disponível em: [Memória Arquitetural Local-First, Indexação Lexical e MCP](../architecture/local-first-architectural-memory-mcp.md).
* **CARVALHO, Caio.** *Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis*. Densho, 2026. Disponível em: [Arquitetura Zero-Trust para Agentes e Contenção de Entradas Hostis](zero-trust-agent-triage-and-boundaries.md).
* **CARVALHO, Caio.** *Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)*. Densho, 2026. Disponível em: [Anatomia Formal do Agentic Loop e Ergonomia de Ferramentas (ACI)](agentic-loop-and-tool-ergonomics.md).
* **CARVALHO, Caio.** *Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação*. Densho, 2026. Disponível em: [Engenharia de Avaliação de LLMs, Eval Harnesses e Meta-Avaliação](llm-eval-harnesses-and-meta-evaluation.md).
* **CARVALHO, Caio.** *Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching*. Densho, 2026. Disponível em: [Engenharia de Contexto como Memória Virtual: Sessões, Artefatos e Caching](../architecture/context-engineering-and-virtual-memory.md).
