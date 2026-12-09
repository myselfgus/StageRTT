<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/voither-fina-escuro.svg">
    <img src="docs/marca/voither-fina.svg" alt="Voither" width="240">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/modulos-escuro.svg">
    <img src="docs/marca/modulos.svg" alt="Módulos da Voither: Praticien, Utente, Kalender, Ambiance, Sema, Apotheca, Ward e Polypress" width="420">
  </picture>
</p>

<h1 align="center">RTT · a sala de vídeo da teleconsulta</h1>

<p align="center">
  <img alt="Em produção" src="https://img.shields.io/badge/status-em%20produ%C3%A7%C3%A3o-3f3f46?style=flat-square">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20RealtimeKit-27272a?style=flat-square">
  <img alt="Vídeo" src="https://img.shields.io/badge/v%C3%ADdeo-m%C3%A9dico%20e%20paciente-3f3f46?style=flat-square">
  <img alt="Acesso" src="https://img.shields.io/badge/acesso-p%C3%A1gina%20%C2%B7%20API%20%C2%B7%20RPC-27272a?style=flat-square">
</p>

---

O **RTT** (Worker `dr-teleconsulta`) é a **sala de vídeo** da consulta online. O paciente entra pela página dele, o médico pela sua, e os dois se encontram numa sala com vídeo, áudio, chat e três ferramentas compartilhadas. A sala é do [Cloudflare RealtimeKit](https://developers.cloudflare.com/realtime/realtimekit/); este Worker é a camada que decide **quem entra, com que papel e quando**, e que controla a gravação.

O serviço não tem banco de dados. Ele não sabe o que é um horário nem quem é o paciente: pergunta à [agenda](https://github.com/myselfgus/StageSchedular) se a sala pode abrir e ao [cadastro](https://github.com/myselfgus/StageUsager) qual é a sala de cada pessoa. O que ele guarda é só o que cabe em um cookie assinado.

Quatro regras orientam o código:

1. **A credencial do RealtimeKit nunca chega ao navegador.** Toda chamada à API do RealtimeKit sai do Worker. O navegador recebe apenas o token de um participante.
2. **Falha fechada.** Se a agenda não responde, ou responde em formato inesperado, o paciente não entra. A resposta é "não foi possível verificar", nunca "pode entrar".
3. **A sala nunca grava sozinha.** A gravação começa por um ato do médico, e o Worker garante que não exista uma segunda gravação da mesma sala.
4. **As regras são funções puras.** A decisão de acesso e a ordem das chamadas de gravação ficam em `worker/regras.ts`, sem nenhum import, e são testadas direto.

## Sumário

- [Na Voither](#na-voither)
- [Arquitetura](#arquitetura)
- [Como o paciente entra](#como-o-paciente-entra)
- [O portão da sala](#o-portão-da-sala)
- [A espera do paciente](#a-espera-do-paciente)
- [Sala fixa e sala por nome](#sala-fixa-e-sala-por-nome)
- [Como o médico entra](#como-o-médico-entra)
- [Gravação](#gravação)
- [Encerramento](#encerramento)
- [Configuração das salas](#configuração-das-salas)
- [Ferramentas dentro da sala](#ferramentas-dentro-da-sala)
- [Pontos de acesso](#pontos-de-acesso)
- [Ligações com a plataforma](#ligações-com-a-plataforma)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Recursos e dados](#recursos-e-dados)
- [Tecnologia](#tecnologia)
- [Comandos](#comandos)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Testes](#testes)
- [Sobre esta cópia pública](#sobre-esta-cópia-pública)
- [Autoria](#autoria)

## Na Voither

A **Voither** é a plataforma. Cada módulo dela tem um nome, um ícone e uma cor. Este repositório (Worker `dr-teleconsulta`) é infraestrutura comum aos módulos.

| | Módulo | Papel | Cor | Código público |
|---|---|---|---|---|
| <img src="docs/marca/praticien.svg" alt="" height="22"> | Voither Praticien | médico | esmeralda `#00764F` | [StagePraticien](https://github.com/myselfgus/StagePraticien) |
| <img src="docs/marca/utente.svg" alt="" height="22"> | Voither Utente | paciente | safira `#3A58C3` | [WorkerPatientAgent](https://github.com/myselfgus/WorkerPatientAgent) |
| <img src="docs/marca/kalender.svg" alt="" height="22"> | Voither Kalender | agenda | água-marinha `#008399` | [StageSchedular](https://github.com/myselfgus/StageSchedular) |
| <img src="docs/marca/ambiance.svg" alt="" height="22"> | Voither Ambiance | consulta | rubi `#AF283D` | [StageAmbiance](https://github.com/myselfgus/StageAmbiance), [WorkerScribeMeetings](https://github.com/myselfgus/WorkerScribeMeetings) |
| <img src="docs/marca/sema.svg" alt="" height="22"> | Voither Sema | linguagem | ametista `#7945AB` | [StageSemiolex](https://github.com/myselfgus/StageSemiolex) |
| <img src="docs/marca/apotheca.svg" alt="" height="22"> | Voither Apotheca | prescrição | topázio `#AB7306` | [apotheca](https://github.com/myselfgus/apotheca) |
| <img src="docs/marca/ward.svg" alt="" height="22"> | Voither Ward | gestão | cornalina `#B64E10` | — |
| <img src="docs/marca/polypress.svg" alt="" height="22"> | Voither Polypress | mídia | turmalina `#A8347F` | [WorkerMultimodalMedia](https://github.com/myselfgus/WorkerMultimodalMedia) |

Infraestrutura comum aos módulos: [WorkerDevelopWorker](https://github.com/myselfgus/WorkerDevelopWorker), [UsersAccessEntrance](https://github.com/myselfgus/UsersAccessEntrance), [TrainingNewTrainees](https://github.com/myselfgus/TrainingNewTrainees), [LinguisticClinicalCorpus](https://github.com/myselfgus/LinguisticClinicalCorpus), [StageRTT](https://github.com/myselfgus/StageRTT), [StageMCP](https://github.com/myselfgus/StageMCP).

### Com quem este serviço conversa

```mermaid
flowchart LR
  n_dr_teleconsulta(["RTT<br/>dr-teleconsulta"])
  n_dr_agenda["Voither Kalender<br/>dr-agenda"]:::kalender
  n_dr_clientes["Voither Utente<br/>dr-clientes"]:::utente
  n_s_ambiance["Voither Ambiance<br/>s-ambiance"]:::ambiance
  n_dr_doctor["Voither Praticien<br/>dr-doctor"]:::praticien
  n_dr_teleconsulta -->|"fetch"| n_dr_agenda
  n_dr_teleconsulta -->|"ClientesRPC"| n_dr_clientes
  n_s_ambiance -->|"TeleconsultaRPC"| n_dr_teleconsulta
  n_dr_agenda -->|"fetch"| n_dr_teleconsulta
  n_dr_doctor -->|"TeleconsultaRPC"| n_dr_teleconsulta
  classDef praticien stroke:#00764F,stroke-width:2px
  classDef utente stroke:#3A58C3,stroke-width:2px
  classDef kalender stroke:#008399,stroke-width:2px
  classDef ambiance stroke:#AF283D,stroke-width:2px
  style n_dr_teleconsulta stroke-width:4px
```

As setas vêm das ligações de serviço declaradas no `wrangler.jsonc` deste repositório e dos outros repositórios públicos da Voither. O rótulo da seta é o ponto de entrada chamado (`fetch` quando a chamada é HTTP).

## Arquitetura

```mermaid
flowchart LR
    subgraph Navegador
        PAC["Paciente<br/>/sala/nome"]
        MED["Médico<br/>/ e /host/nome"]
    end

    subgraph W["Worker dr-teleconsulta"]
        ROTAS["Rotas Hono<br/>worker/index.ts"]
        REG["Regras puras<br/>regras.ts"]
        AUTH["Identidade do médico<br/>auth.ts"]
        RTKC["Cliente REST do RealtimeKit<br/>realtimekit.ts"]
        RPC["TeleconsultaRPC"]
        SPA["Página da sala<br/>React e UI Kit"]
    end

    RTK["Cloudflare RealtimeKit<br/>salas, participantes, gravação"]
    AG["Kalender<br/>a sala pode abrir?"]
    CL["Utente<br/>sala fixa e conferência"]
    R2[("R2<br/>gravações")]
    AMB["Ambiance e Praticien"]

    PAC & MED --> SPA
    SPA --> ROTAS
    ROTAS --> AUTH
    ROTAS --> REG
    ROTAS --> RTKC
    RPC --> REG
    RPC --> RTKC
    AMB --> RPC
    REG -.decide com a resposta de.-> AG
    ROTAS --> AG
    ROTAS --> CL
    RTKC --> RTK
    RTK --> R2
    PAC & MED -.mídia.-> RTK
```

O vídeo e o áudio não passam pelo Worker. Depois que o navegador recebe o token de participante, ele se liga direto ao RealtimeKit. O Worker fica com o plano de controle: criar sala, emitir token, iniciar e parar gravação, encerrar sessão.

## Como o paciente entra

```mermaid
sequenceDiagram
    autonumber
    actor P as Paciente
    participant T as RTT
    participant C as Utente
    participant A as Kalender
    participant R as RealtimeKit

    P->>T: abre /sala/nome-da-sala
    T->>C: qual é a sala deste nome?
    C-->>T: pede a conferência de um dado do cadastro
    P->>T: informa o dado pedido
    T->>C: confere
    C-->>T: confere, e esta é a sala
    T-->>P: cookie assinado, válido por 12 horas
    P->>T: quero entrar (POST /api/meetings/join)
    T->>A: esta sala pode abrir para o paciente?
    A-->>T: pode, horário pago e consulta aberta
    T->>C: token do paciente para a sala dele
    C-->>T: token de participante
    T-->>P: token
    P->>R: entra na sala
    T-)A: o paciente entrou
```

O aviso de que o paciente entrou é enviado em segundo plano e não bloqueia a entrada: se a agenda estiver fora do ar nesse instante, o paciente entra do mesmo jeito e só o registro do horário de entrada se perde.

## O portão da sala

A agenda responde com um objeto que tem ao menos `allowed`. A função `respostaDoAcesso` transforma essa resposta em um código HTTP, sempre na mesma ordem: verificação, médico, sala, pagamento.

```mermaid
flowchart TD
    Q["Resposta da agenda"] --> V{"Veio um objeto com<br/>allowed booleano?"}
    V -- não --> E503["503 verificacao_indisponivel<br/>não foi possível verificar agora"]
    V -- sim --> M{"O médico abriu<br/>a consulta?"}
    M -- não --> E409["409 aguardando_medico"]
    M -- sim --> F{"O médico fechou<br/>a sala deste horário?"}
    F -- sim --> E423["423 room_closed"]
    F -- não --> P{"allowed?"}
    P -- não --> E402["402 payment_required<br/>com link de pagamento e valor"]
    P -- sim --> OK["Entra"]
```

| Código | Significado | O que a página mostra |
|---|---|---|
| 503 | a agenda não pôde ser consultada | espera e tenta de novo sozinha |
| 409 | consulta ainda não aberta pelo médico | sala de espera |
| 423 | sala fechada pelo médico | aviso de sala fechada |
| 402 | horário não pago | valor e botão de pagamento |

A ordem importa. Um paciente que ainda não pagou e cujo médico ainda não abriu a consulta vê a sala de espera, não a cobrança: o pagamento só é cobrado na porta quando a consulta está de fato acontecendo.

## A espera do paciente

```mermaid
stateDiagram-v2
    [*] --> Conferencia: abriu /sala/nome
    Conferencia --> Antessala: dado do cadastro confere
    Conferencia --> Conferencia: não confere
    Conferencia --> Bloqueado: muitas tentativas
    Bloqueado --> Conferencia: depois de 15 minutos
    Antessala --> Esperando: médico ainda não abriu
    Antessala --> Pagamento: horário não pago
    Antessala --> SalaFechada: médico fechou a sala
    Esperando --> Esperando: confere de novo a cada 10 s
    Esperando --> NaSala: consulta aberta
    Pagamento --> Antessala: pagou e voltou
    Antessala --> NaSala: tudo certo
    NaSala --> Encerrada: saiu ou o médico encerrou
    Encerrada --> [*]
```

Enquanto espera, a página consulta `GET /api/meetings/:id/access` a cada 10 segundos. Quando a consulta libera e o nome do paciente já é conhecido, ele entra sozinho, sem precisar tocar em nada. Essa rota pública devolve só o necessário para a tela de espera e de pagamento: situação, título do horário, valor e link de pagamento.

## Sala fixa e sala por nome

Cada paciente tem uma sala própria, com endereço estável (`/sala/<nome>`). O médico abre a mesma sala em `/host/<nome>`. O paciente não recebe um link novo a cada consulta.

O endereço por nome é fácil de adivinhar, então ele não abre a sala sozinho. Antes, o paciente confere **um dado do cadastro**, que o Utente escolhe entre CPF, data de nascimento, CEP e nome completo. O RTT não vê o cadastro: envia o valor digitado e recebe apenas "confere" ou "não confere". Erros seguidos bloqueiam novas tentativas por 15 minutos. Quando confere, o navegador recebe um cookie assinado (HMAC) que liga aquele nome àquela sala por 12 horas.

Links antigos, no formato `/sala/<identificador da sala>`, continuam funcionando e passam pelo mesmo portão da agenda.

## Como o médico entra

Ações de médico exigem a identidade do médico, resolvida por `resolveDoctor` de duas formas:

```mermaid
flowchart TD
    R["Requisição a uma rota de médico"] --> J{"Tem JWT do<br/>Cloudflare Access?"}
    J -- sim --> VJ["Confere assinatura, audiência,<br/>validade e e-mail permitido"]
    J -- não --> S{"Tem cookie de<br/>sessão assinado?"}
    S -- sim --> VS["Confere a assinatura<br/>e a validade"]
    S -- não --> N["401<br/>com o caminho do login"]
    VJ -- ok --> OK["Segue como médico"]
    VS -- ok --> OK
    VJ -- falhou --> N
    VS -- falhou --> N
```

- **Access na borda:** o domínio fica atrás de um aplicativo do Cloudflare Access. O Worker confere o JWT que o Access injeta, em vez de confiar só no fato de a requisição ter chegado.
- **Login OIDC:** quando não há JWT, `/auth/login` inicia o fluxo OIDC com o Access como provedor, `/auth/callback` confere o `id_token` e grava um cookie de sessão assinado.
- **Só o caminho do paciente é público.** A página estática de `/sala/*` é servida sem identidade. Qualquer outro caminho é do médico.
- **Papéis fixos.** O médico entra com o preset de anfitrião e o paciente com o de participante. O papel `host` em `POST /api/meetings/join` só é aceito com a identidade do médico.

Sem nenhuma dessas configurações (desenvolvimento local), as rotas de médico ficam abertas, com a opção de um PIN simples.

## Gravação

A gravação é só de áudio. `iniciarOuReusarGravacao` existe para lidar com o caso real de dois pedidos chegarem juntos (a tela do médico e o agente, por exemplo):

```mermaid
flowchart TD
    I["iniciarGravacao da sala"] --> A{"Já existe gravação ativa?<br/>INVOKED, RECORDING ou PAUSED"}
    A -- sim --> REU["Devolve a que existe<br/>jaAtiva: true"]
    A -- não --> T1["Inicia gravação só de áudio"]
    T1 -- aceito --> NOVA["Devolve a nova<br/>jaAtiva: false"]
    T1 -- recusado --> B{"Agora existe<br/>uma ativa?"}
    B -- sim --> REU
    B -- não --> C{"A recusa foi do corpo<br/>do pedido? 400 ou 422"}
    C -- não --> ERR["Propaga o erro"]
    C -- sim --> T2["Tenta de novo sem a<br/>configuração de vídeo"]
    T2 -- aceito --> NOVA
    T2 -- recusado --> D{"Existe uma ativa?"}
    D -- sim --> REU
    D -- não --> ERR
```

O resultado é que uma sala tem no máximo uma gravação em andamento, e quem pede duas vezes recebe a mesma. Quando há armazenamento configurado, o arquivo é entregue pelo RealtimeKit em um bucket R2, de onde o [Transcribe Meeting](https://github.com/myselfgus/WorkerTranscribeMeeting) o recolhe para transcrever.

## Encerramento

`encerrarSessao` é escrito para nunca deixar uma gravação aberta para trás:

```mermaid
sequenceDiagram
    autonumber
    participant Q as Quem encerra (Ambiance)
    participant T as RTT
    participant R as RealtimeKit

    Q->>T: encerrarSessao(sala, gravação conhecida)
    opt veio o id da gravação
        T->>R: para essa gravação
    end
    T->>R: existe outra gravação ativa nesta sala?
    opt existe
        T->>R: para essa também
    end
    T->>R: tira todos da sala e encerra a sessão
    T-->>Q: se alguma gravação foi parada, e qual
```

Cada passo registra o seu erro e não impede os seguintes. Sala sem sessão ativa não é erro: encerrar duas vezes é seguro.

## Configuração das salas

Toda sala recebe a mesma configuração, definida em um único lugar (`corpoConfigSala`):

| Configuração | Valor | Por quê |
|---|---|---|
| `record_on_start` | `false` | a sala nunca grava sozinha |
| `transcribe_on_end` | `true` | a transcrição do RealtimeKit sai ao final |
| idioma da transcrição | `pt-BR`, configurável | consultas em português |
| tempo de vida da sessão vazia | 600 s | uma queda de conexão não derruba a sessão |

`configurarTodasAsSalas` lê todas as salas do aplicativo, página por página, e reaplica essa configuração em cada uma. Pode rodar mais de uma vez sem efeito colateral, e as falhas por sala são coletadas em vez de interromper a passada. A leitura paginada tem limite de páginas, como proteção contra laço sem fim.

## Ferramentas dentro da sala

A interface da sala é o UI Kit do RealtimeKit, com textos traduzidos para o português, ícones e fonte próprios e um tema monocromático (os presets ficam em `presets/`). Três ferramentas são registradas como plugins do lado do cliente e usam os armazenamentos colaborativos do RealtimeKit, de modo que médico e paciente veem a mesma coisa ao mesmo tempo:

| Ferramenta | O que faz |
|---|---|
| **Notas** | um texto compartilhado para combinados, orientações e próximos passos |
| **Documento** | um link que um lado cola e o outro abre |
| **Cronômetro** | o tempo da consulta, igual para os dois |

Nada disso é gravado pelo Worker. O conteúdo vive enquanto a sessão existe.

## Pontos de acesso

### Página

| Caminho | Para quem | O que é |
|---|---|---|
| `/` | médico | início, com as sessões do dia |
| `/host/<nome>` | médico | entra como anfitrião na sala do paciente |
| `/sala/<nome>` | paciente | conferência, antessala e sala |
| `/sala/<nome>/encerrada` | paciente | fim da chamada |

### API

| Rota | Quem | O que faz |
|---|---|---|
| `POST /api/meetings/join` | paciente ou médico | emite o token de participante, depois do portão |
| `GET /api/meetings/:id/access` | paciente | situação da sala para a tela de espera |
| `GET /api/salas/:slug` · `POST /api/salas/:slug` | paciente | acha a sala por nome e confere o dado do cadastro |
| `GET /api/salas/:slug/host` | médico | acha a sala por nome |
| `POST /api/meetings` | médico | cria uma sala avulsa |
| `POST /api/recordings/start` | médico | inicia a gravação |
| `GET /api/sessions` | médico | sessões ativas, vindas da agenda |
| `GET /auth/login` · `/auth/callback` · `/auth/logout` | médico | login OIDC |
| `POST /internal/meetings` | Workers da plataforma | cria sala, com segredo interno |

### TeleconsultaRPC

Entrada por service binding. Não tem rota pública: a confiança é o próprio binding.

| Método | O que faz |
|---|---|
| `listSessions` | sessões ativas |
| `createMeeting` · `createInternalMeeting` | cria sala |
| `salaHost` | acha a sala de um paciente pelo nome |
| `entrarComoMedico` | token novo de anfitrião |
| `iniciarGravacao` | inicia ou reaproveita a gravação de áudio |
| `encerrarSessao` | para as gravações e encerra a sessão |
| `configurarSala` · `configurarTodasAsSalas` | aplica a configuração padrão |
| `startRecording` | forma antiga de iniciar a gravação, mantida por compatibilidade |

## Ligações com a plataforma

| Serviço | Sentido | Para quê |
|---|---|---|
| [Kalender](https://github.com/myselfgus/StageSchedular) | RTT chama e é chamado | o portão da sala, o aviso de entrada do paciente, as sessões ativas; a agenda pede salas avulsas |
| [Utente](https://github.com/myselfgus/StageUsager) | RTT chama | sala fixa do paciente, conferência por dado do cadastro, token do paciente |
| [Ambiance](https://github.com/myselfgus/StageAmbiance) | chama o RTT | entrar como médico, gravar e encerrar a consulta por vídeo |
| [Praticien](https://github.com/myselfgus/StagePraticien) | chama o RTT | o agente do médico cria e consulta salas |
| [Transcribe Meeting](https://github.com/myselfgus/WorkerTranscribeMeeting) | indireto | recolhe do R2 as gravações para transcrever |

## Segurança e privacidade

- **Credencial só no servidor.** O token da API do RealtimeKit fica nos segredos do Worker e nunca é enviado ao navegador.
- **Token de participante por entrada.** Cada entrada de anfitrião recebe um token novo. O paciente recebe o token da sua própria sala, emitido pelo cadastro.
- **Entrada do paciente condicionada.** Horário pago ou liberado, consulta aberta pelo médico e sala não fechada. Sem resposta válida da agenda, não entra.
- **Sala por nome com conferência.** O nome da sala sozinho não abre nada. Tentativas erradas seguidas são bloqueadas por 15 minutos.
- **Ações de médico com identidade conferida.** JWT do Access ou cookie de sessão, ambos com assinatura verificada, e e-mail em lista permitida.
- **Rotas internas com segredo**, e RPC só por service binding.
- **Cookies assinados** com HMAC, `HttpOnly`, com validade curta.
- **Sem conteúdo clínico.** O Worker não tem banco. Gravação e transcrição seguem para os serviços que cuidam delas. A rota pública de situação da sala não expõe dados do paciente além do título do horário.
- **Identificadores validados.** O identificador da sala e o nome da sala passam por expressão regular antes de qualquer uso.

## Recursos e dados

Onde este Worker guarda dados e o que ele usa da Cloudflare, lido do `wrangler.jsonc`.

```mermaid
flowchart LR
  W(["Worker<br/>dr-teleconsulta"])
  W --- r1["Arquivos estáticos"]
```

| Recurso | Nome | Binding |
|---|---|---|
| Arquivos estáticos | — | — |

## Tecnologia

| Camada | Uso |
|---|---|
| Cloudflare Workers com Hono | API da sala e plano de controle |
| Cloudflare RealtimeKit | vídeo, áudio, chat, gravação e transcrição |
| RealtimeKit UI Kit com React | página da sala |
| `WorkerEntrypoint` | `TeleconsultaRPC`, chamado por service binding |
| Cloudflare Access (JWT e OIDC) | identidade do médico |
| R2 | destino das gravações |
| zod | validação da entrada |
| Vite e Tailwind | construção e estilo da página |

## Comandos

| Comando | O que roda |
|---|---|
| `npm run dev` | `vite` |
| `npm run build` | `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.worker.json && vite build` |
| `npm run preview` | `pnpm run build && wrangler dev` |
| `npm run deploy` | `pnpm run build && wrangler deploy` |
| `npm run cf-typegen` | `wrangler types` |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.worker.json` |
| `npm run test` | `node --experimental-strip-types --test tests/*.test.ts` |

Nesta cópia, os endereços e identificadores do `wrangler.jsonc` são exemplos. Para publicar, é preciso trocar pelos da própria conta Cloudflare.

## Estrutura do repositório

```
worker/
  index.ts         rotas, login, portão da sala e TeleconsultaRPC
  regras.ts        regras puras: acesso, gravação única, encerramento, paginação
  realtimekit.ts   cliente REST do RealtimeKit (só no servidor)
  auth.ts          JWT do Access, login OIDC e cookies assinados
  env.ts           bindings e variáveis
src/
  pages/           início, sala por nome, sala do paciente, sala do médico, fim da chamada
  components/      moldura da página e a sala (UI Kit)
  lib/plugins.ts   notas, documento e cronômetro compartilhados
  lib/rtk-pt.ts    textos da sala em português
presets/           presets de anfitrião e de participante do RealtimeKit
tests/             testes das regras
```

## Testes

`pnpm test` roda os testes com o executor nativo do Node. Como as regras não têm imports, elas são testadas sem simular rede: a ordem do portão da sala (verificação, médico, sala, pagamento), a validação da resposta da agenda, a gravação única com pedidos simultâneos e com recusa da API, o encerramento com gravações esquecidas e a leitura paginada das salas.

## Sobre esta cópia pública

- **Estado do código:** igual ao da fonte em 05/12/2026 (commit `7b10da6` da fonte).
- **O que muda em relação à fonte:** 8 arquivos, em que endereços e identificadores de implantação foram trocados por exemplos. Os outros arquivos de código são idênticos, um a um.
- **O que não vem:** as notas internas de desenvolvimento e o histórico de commits, que ficam na fonte.
- **Uso:** público para leitura; todos os direitos reservados. Veja [LICENSE](LICENSE).

## Autoria

Criado e mantido por **Gustavo Mendes e Silva** (IREAJE). Contato: doctor@drgustavomendes.com.
