# Contrato canônico — Cadastro

Este documento descreve as regras compartilhadas entre Web e Android.

## Fonte de verdade

- Histórico local do Adesart pode ser usado para continuidade de rascunhos e preenchimento auxiliar.
- Histórico local concluído não determina sozinho a situação atual do beneficiário.
- Situação atual e elegibilidade dependentes do ERP devem ser resolvidas pelo backend canônico.
- O Android não pode criar uma interpretação própria de respostas do ERP.

## Cadastro pendente

Os status locais considerados pendentes são:

- `incompleto`
- `adesoes_pendentes`

Web e Android devem usar a mesma classificação.

### Persistência de um cadastro existente

- Web, Android e iOS devem atualizar o mesmo `cadastroId` via `PATCH`; `POST`
  na tabela é reservado à criação. O filtro `id=eq.<id>` não transforma um
  `POST` em atualização.
- A atualização só tem sucesso quando o backend retorna exatamente o registro
  solicitado. Resposta vazia, conflito ou falha de leitura não autorizam continuar
  com um snapshot antigo nem gravar em outro ID encontrado pelo CPF.
- O Android deve terminar o salvamento automático em andamento antes da gravação
  final e impedir novos autosaves durante o envio. Não cancelar uma escrita HTTP
  em andamento para iniciar outra: o servidor pode já ter recebido a primeira.
- Falhas devem manter método, endpoint, status HTTP, código do backend e ID da
  requisição quando disponível. O erro original deve permanecer acessível para
  diagnóstico, sem incluir tokens nos registros.
- `erp-novo-usuario2` continua sendo a autoridade para concluir a adesão e persistir
  seus metadados; a correção de transporte não altera essa transação.

## Elegibilidade para nova adesão e recadastro

- A configuração canônica é `cadastro_config`, registro `id=1`, lida pelo backend
  a cada consulta e novamente antes do envio. Não usar listas fixas nos clientes.
- Um vínculo do CPF impede nova adesão somente quando `codigoSituacao` pertence a
  `situacoes_que_barram` **e** `codigoPlano` não pertence a `planos_validos`.
  Isso também vale para situação ATIVO, tanto para titulares quanto dependentes.
- Com situações `[1,4,6]` e planos `[4,11,3,26]`, o plano 3 (Particular) ativo
  permite recadastro. Remover o plano 3 da configuração faz esse vínculo bloquear.
  Outro vínculo impeditivo do mesmo CPF mantém o bloqueio; vínculos de outros CPFs
  não participam da decisão. Uma lista vazia não deve ser substituída por padrões.
- `erp-check-associado`, `erp-novo-usuario2` (incluindo pendências do Link) e
  `cadastro-public-submit` usam a mesma decisão de `_shared/cadastro-rules.ts`.
  Web e Android consomem `shouldBlock`/`blockReason` na consulta e a rejeição
  estruturada no envio; iOS consome o Web canônico via WKWebView.
- Bloqueio por vínculo ativo usa `CPF_ACTIVE_IN_ERP`; demais situações impeditivas
  usam `CPF_BLOCKED_BY_CADASTRO_CONFIG`, sem afirmar que o CPF está ativo.
- Elegibilidade para recadastro não comprova criação no ERP. Na reconciliação do
  envio interno, vínculo ativo anterior na empresa de destino continua sendo
  identificado mesmo se o plano permitir recadastro. Vínculo de outra empresa
  ou de dependente não pode confirmar a nova adesão de titular.
- `planos_ocultos` controla novas seleções de plano, sem bloquear por si só o plano
  histórico do titular; `codigos_empresa_invalidos` controla a empresa de destino.
- O roteamento do Link para inclusão de dependentes continua exigindo titular
  ativo na empresa do próprio Link. Essa decisão é distinta de nova adesão.

## Carregamento e aplicacao de Configuracoes > Geral

- `cadastro_config.id=1` deve existir, conter as quatro listas e as quatro flags booleanas.
  Ausencia, resposta incompleta ou erro de leitura interrompem o fluxo com mensagem e
  tentativa explicita; nunca significam listas vazias ou flags padrao.
- Codigos sao inteiros nao negativos. Espacos e zeros a esquerda sao normalizados;
  entradas invalidas rejeitam todo o salvamento. Uma lista explicitamente vazia e valida.
- Web e Android atualizam a configuracao ao retornar ao aplicativo e a cada 30 segundos
  enquanto visivel. Web tambem revalida por Realtime. Respostas antigas nao podem
  substituir uma leitura iniciada depois de uma alteracao. Falhas invalidam o snapshot,
  preservando os dados e anexos em edicao. iOS recebe a mesma regra pelo Web canonico.
- Sem configuracao valida, nenhum plano pode ser oferecido. Plano 5 em `planos_ocultos`
  fica fora dos seletores de titular e dependente, inclusive rascunhos e Link.
  O catalogo bruto da empresa continua completo para historico e para permitir reexibir
  planos removidos da lista. O backend revalida todos os planos enviados na operacao.
- `situacoes_que_barram` e `planos_validos` seguem a regra de elegibilidade acima.
  `codigos_empresa_invalidos` contem codigos de **situacao da empresa**, nao IDs de empresas.
- `ativar_lemmit`, `lemmit_dependente` e `lemmit_inclusao_dependente` sao independentes.
  `lemit-consulta-pessoa` exige `contexto` igual a `titular`, `dependente` ou
  `inclusao_dependente`, consulta a flag correspondente e rejeita com `LEMMIT_DISABLED`
  antes de qualquer consumo externo. Contexto ausente exige atualizacao do cliente;
  nao se presume um fluxo. Os contratos especificos do Link publico continuam separados.
- `exigir_arquivo=true` tambem e validado por `erp-novo-usuario2` antes do ERP.
  Desativa-lo nao remove exigencias independentes de documentos de pendencias do Link
  ou do envio de documentos por e-mail.

### Publicacao desta correcao

Nao ha migration: as colunas e permissoes de leitura ja existem. Publicar o Web,
que atende tambem ao shell iOS, e distribuir uma nova versao Android. O iOS atual
nao exige novo binario porque carrega o Web remoto.

Publicar novamente as Edge Functions que importam `cadastro-rules.ts`:
`cadastro-link-resolve`, `cadastro-public-authenticate`, `cadastro-public-contract-prepare`,
`cadastro-public-dependent-submit`, `cadastro-public-submit`, `erp-check-associado`,
`erp-novo-dependente`, `erp-novo-usuario2` e `lemit-consulta-pessoa`.
Preparar clientes com `contexto` antes de ativar a nova Edge Lemmit; versoes antigas
receberao `LEMMIT_CONTEXT_REQUIRED` nessa consulta e precisam ser atualizadas.

Validacoes: `npm run test:cadastro-config`, testes Deno de `cadastro-config.test.ts`
e `cadastro-rules.test.ts`, e `:app:testStandardDebugUnitTest` (inclui `CadastroConfigTest`).

## Dependente ativo

O cliente Android não pode transformar uma mensagem textual como
"já cadastrado e ativo no contrato" em estado de negócio por conta própria.

Qualquer indicação de dependente ativo deve vir de uma decisão estruturada do
backend canônico baseada nos dados atuais do ERP.

## Unicidade de CPF na mesma adesao ou inclusao

O CPF normalizado (somente digitos) deve aparecer no maximo uma vez entre o titular
e os dependentes enviados na mesma operacao. A regra bloqueia tanto CPF repetido
entre dependentes quanto CPF de dependente igual ao CPF do titular.

Web, Android e iOS (pelo Web canonico no shell atual) devem apresentar o bloqueio
assim que o CPF completo for informado. O backend canonico deve repetir a validacao
antes de chamar o ERP, inclusive para solicitacoes recebidas por Link, rascunhos
retomados e chamadas diretas.

## Carência de atendimento enviada ao ERP

Em todos os fluxos de adesão e inclusão de dependentes, cada participante enviado
ao ERP deve receber `carenciaAtendimento: 1`. Os clientes usam esse valor como
padrão e as Edge Functions canônicas o aplicam ao payload antes do envio.

## Envio ao ERP e anexos

A criação da adesão no ERP e a entrega de documentos são eventos distintos.

Uma falha de entrega de documento não autoriza o cliente a concluir que a adesão
não foi criada nem a reenviar automaticamente a criação sem reconciliação.

### Transporte e confirmação do resultado

- O tempo de espera do cliente abrange a Edge Function inteira: validações,
  chamada ERP (até 45 segundos), persistência e enfileiramento. O Android usa
  conexão de 15 segundos, requisições comuns de 60 segundos e 180 segundos para
  `erp-novo-usuario2` e `erp-novo-dependente`. Os limites são finitos e explícitos.
- O transporte não pode repetir uma escrita automaticamente após perder a
  resposta. A chave de idempotência continua vinculada ao mesmo cadastro.
- A confirmação de criação/PATCH usa a representação retornada pela escrita.
  Carregar a lista e os contadores é uma leitura independente. Falha nessa leitura
  não invalida a escrita nem permite apresentar um snapshot antigo como atual.
- `canonicalSync.ok=true` deve identificar o cadastro solicitado. Replays
  explicitamente confirmados pelo backend preservam a confirmação. Sem essa
  evidência, informar que o ERP confirmou mas a persistência exige verificação;
  não anunciar conclusão completa nem repetir o envio.
- Anexo exige `queued=true` ou `already_processed=true` na resposta canônica;
  havendo múltiplos anexos, todos precisam de confirmação. Ausência/erro na fila
  fica explícita, com o ID do cadastro para diagnóstico. Não executar enqueue
  alternativo no cliente nem prometer entrega sem confirmação.
- Os casos de `cadastro-send-result.cases.json` são executados no Android e no
  Web, incluindo o iOS que usa o Web canônico via WKWebView.
- A recuperação existente no Android após perda da resposta consulta somente o
  mesmo ID. Exige `status=enviado` e resposta ERP de sucesso persistida. Não usa
  CPF ativo como prova, não repete POST e não captura cancelamento nem rejeições
  HTTP como se fossem falhas transitórias. Se a consulta falhar, ambas as causas
  ficam no diagnóstico; ausência de confirmação permanece resultado incerto.
- A atualização periódica de lista é somente leitura, a cada 25 segundos,
  sem sobreposição. A tela exibe falhas de leitura e oferece atualização manual;
  o erro só desaparece após nova leitura confirmada.

## Paridade

Quando Web e Android precisarem de uma mesma decisão de negócio, a preferência é:

1. implementar a decisão uma única vez no backend canônico;
2. retornar resposta estruturada;
3. Web e Android apenas renderizam a decisão.

Regras duplicadas nos clientes devem ser evitadas.

## E-mail de conclusao interna (Web, Android e iOS)

- Sem endereco, a decisao fica registrada como `skipped`, sem copiar anexos para e-mail ou acionar SMTP. Uma fila `awaiting_erp` anterior da mesma operacao e dispensada; entregas ja liberadas nao podem ser canceladas dessa forma. Worker e retry administrativo nao processam `skipped`. Regras de documento para ERP permanecem inalteradas.

- Nova adesao e inclusao de dependentes permitem concluir sem e-mail. Quando informado, o endereco deve ser valido e confirmado.
- Nova adesao e inclusao sempre exibem modal antes da conclusao, inclusive sem e-mail informado. Nova adesao preenche com o contato de e-mail marcado como principal (nunca o primeiro da lista); inclusao usa o e-mail do titular informado no formulario. Sem endereco informado, a modal permite informar um endereco ou escolher **Concluir sem e-mail**; nunca avanca automaticamente. A modal permite apagar o endereco e concluir sem envio. Voltar/cancelar nao envia ao ERP.
- A selecao de principal e independente por tipo de contato: marcar telefone nao desmarca e-mail. Ao abrir a adesao, o formulario hidrata os contatos carregados antes de restaurar o rascunho. Respostas assincronas de CEP atualizam somente o endereco e preservam a selecao de contatos feita enquanto a consulta estava pendente. A confirmacao usa a selecao atual da tela.
- A modal permite corrigir o endereco e exige clicar em **Confirmar e concluir**. Ambos os fluxos enviam `titularEmail` e `titularEmailConfirmed: true` fora de `dados`; esses campos pertencem ao contrato Adesart e nao sao encaminhados ao ERP.
- O backend usa exclusivamente o endereco confirmado no snapshot da fila e registra `emailSource=explicit_confirmation`. O worker envia para esse mesmo snapshot.
- O principal serve somente para preencher inicialmente a modal. O endereco confirmado nela prevalece sobre qualquer contato principal, contato cadastrado ou endereco do ERP, inclusive quando nao existe principal. Alterar o destinatario na modal nao depende de marcar esse novo endereco como principal.
- Titular recebe o modelo canonico de boas-vindas, com o vendedor da operacao quando vinculado. O codigo de vendedor `0` representa cadastro sem vendedor: o e-mail permanece personalizado para o titular, sem nome/botao de contato de consultor. Operador e adesionista nao substituem o vendedor. Codigos invalidos ou falhas na consulta de um vendedor informado continuam bloqueando a preparacao com erro observavel. Essa regra fica no backend compartilhado por Web, Android e iOS.
- Nao existe geracao de aceite digital nos fluxos internos. O e-mail envia os arquivos anexados durante a operacao (PDF, JPG ou PNG), incluindo o contrato assinado quando esse for o arquivo anexado. Sem PDF de cobertura. O Link publico preserva seu aceite, cobertura e os quatro tutoriais.
- O e-mail interno descreve os documentos anexados e mostra apenas os tres primeiros tutoriais; remove o item 04 de atualizacao do cartao de credito tanto no HTML quanto no texto simples.
- Nova adesao usa o arquivo persistido no cadastro. Inclusao envia `emailDocuments: [{path,name}]` fora de `dados`, para os anexos dos dependentes dessa operacao. O backend le os arquivos com as permissoes do operador e guarda copias com hash em `contracts/internal-documents/` antes de chamar o ERP. Nao encaminha essa lista ao ERP.
- A copia de documentos do envio automatico usa PDF/JPG/PNG, 5 MB por arquivo e 15 MB por e-mail. Caminhos repetidos nao duplicam anexos. Falhas nesta preparacao sao registradas e apresentadas em `welcomeDelivery`, sem interromper a adesao. As exigencias de documento para o ERP permanecem independentes.
- E-mail preenchido sem confirmacao explicita nao autoriza entrega: registra falha de preparacao, mas permite concluir a adesao. Nao ha escolha automatica de contatos locais ou do ERP para o envio automatico. O Link publico preserva seu fluxo existente.
- `contract_delivery_jobs` recebe snapshot imutavel, chave da operacao e estado `awaiting_erp`
  antes da escrita ERP. Esse estado nao e consumido pelo worker.
- A gravacao canonica da adesao (cadastros) ou da confirmacao da inclusao (api_logs) libera
  `pending` na MESMA transacao. Somente gravacoes com JWT service_role podem liberar a fila;
  PATCH autenticado do cliente nao representa confirmacao ERP.
- Repeticoes nao substituem destinatario/snapshot nem reiniciam jobs enviados. Conflito de snapshot
  exige verificacao; timeout de ERP mantem `awaiting_erp`, sem disparo nem reenvio automatico.

### Revisoes de conclusao interna

- `internal_completion_attempts` controla cada tentativa no backend. A fila continua
  em `awaiting_erp` ate confirmacao; o resultado ERP tem estado proprio, distinto da entrega.
- Requisicoes simultaneas da mesma operacao nao podem executar dois POSTs ERP.
  Expirar um envio muda seu resultado para incerto e nunca autoriza repeticao automatica.
- Uma tentativa sem envio ou com ausencia de criacao confirmada pode receber nova
  revisao no mesmo cadastro. Snapshots antigos e evidencias ficam preservados;
  e-mails ja liberados nao podem mudar de destinatario nem reiniciar a entrega.
- O trigger de confirmacao exige o UUID da mesma tentativa. Falhas apos confirmacao
  ERP nao autorizam criar outra adesao. Conclusao confirmada retorna a resposta existente.
- Respostas negativas sem garantia de rollback integral exigem reconciliacao canonica;
  texto de erro, CPF ativo ou tempo decorrido nao comprovam ausencia de criacao.
- Web, Android e iOS apresentam a mensagem e referencia canonicas. Uma recusa HTTP
  nao autoriza o cliente a gravar `status=incompleto` ou substituir a resposta persistida.
- Conflitos de uma tentativa anterior preservam o motivo registrado e a referencia.
  Para legados sem tentativa, `completionJobId` identifica a fila e a mensagem ja
  contem esse UUID; `previousError` e diagnostico, nunca autorizacao para reenvio.
- CEP do responsavel financeiro exige oito digitos em Web, Android e iOS. O backend
  repete essa validacao antes do POST ERP (`CADASTRO_CEP_INVALID`, HTTP 422), encerra
  a preparacao como `not_sent` e permite corrigir o mesmo cadastro. Confirmacoes
  anteriores continuam idempotentes, mesmo com um payload local desatualizado.
- Procedimento, estados, publicacao coordenada e RPC de revisao administrativa:
  [Controle de tentativas](../../docs/CONTROLE_TENTATIVAS_CONCLUSAO.md).
- `welcomeDelivery` informa `queued`, `jobId`, `status` ou `error`. Falha de e-mail nao desfaz
  conclusao ERP e nunca autoriza repetir o cadastro. Clientes exibem essa distincao.
- Preparacao, armazenamento e consulta da fila de e-mail nao condicionam a autorizacao do POST ERP.
  Preparacao limitada a 20 segundos, com cancelamento das requisicoes de Storage/banco;
  consultas/registro do diagnostico limitados a 3 segundos. Timeout de e-mail gera aviso,
  enquanto a lease ERP continua obrigatoria. Preparacao tardia nao altera tentativa ja enviada.
  `email_error` preserva o diagnostico na tentativa; falha ao registra-lo permanece nos logs.
  A confirmacao canonica isola apenas falhas da liberacao da fila e registra o erro, mantendo
  obrigatorias a prova ERP e a persistencia comercial. Web, Android e iOS avisam que o e-mail
  pode ser enviado depois na aba Cadastradas; nao reabrem a adesao por esse motivo.
- Worker envia os bytes originais das copias, verifica o hash e usa os retries/lease existentes. A limpeza dos arquivos temporarios pelo fluxo ERP nao afeta o e-mail. Confirmacao da fila exige a mesma lease.
- SMTP nao oferece garantia absoluta de exatamente uma entrega em caso de perda de confirmacao
  depois da aceitacao da mensagem. O Message-ID e estavel por job; nao criar jobs duplicados.
- Reprocessamento administrativo explicito, service_role: `retry_internal_completion_email(job_id)`
  aceita somente jobs internos `failed`; nunca `sent`, `processing` ou `awaiting_erp`.
  Para `awaiting_erp`, verificar primeiro a confirmacao ERP e corrigir/regravar a confirmacao
  canonica no backend; nao disparar por inferencia do cliente.
- Android consome o contrato canonico; iOS usa o Web via WKWebView. Nenhuma regra de envio
  foi criada no shared mobile ou no host iOS.
- `20261204150000_configure_contract_delivery_worker.sql` configura credencial interna
  exclusiva e substitui o dispatcher que dependia de app.settings ausentes. Gateway JWT
  desabilitado apenas no worker; o handler exige service_role ou token privado. Cron a cada
  dois minutos; erros SQL e resultados HTTP permanecem observaveis em cron/pg_net.
- Jobs internos antigos sem snapshot de documentos enviados pelo vendedor exigem revisao explicita; nao geram nem enviam aceite automatico como substituto. Entregas ja enviadas nao sao alteradas ou reenviadas.

### Envio e reenvio pela aba Cadastradas

- Web (incluindo iOS via WKWebView) e Android disponibilizam a acao para todo cadastro
  com `status=enviado` acessivel ao operador, inclusive nas visoes de supervisor/gerente.
- `cadastro-email` valida usuario ativo e acesso ao cadastro com JWT/RLS. Consulta a situacao
  das entregas e recebe o destinatario confirmado apenas para este envio. O preenchimento
  inicial usa o ultimo destinatario registrado ou um contato de e-mail existente; permite
  corrigir ou informar um endereco quando nao houver nenhum. Nao altera contatos nem ERP.
- Anexo opcional por decisao explicita: **sem anexos**, **documentos disponiveis** ou
  **anexar contrato** (PDF/JPG/PNG; ate 5 MB por arquivo, 15 MB no total). Copias de entregas
  liberadas podem ser reutilizadas; snapshots `awaiting_erp`/`skipped` nao sao usados como
  documento confirmado. Se o arquivo escolhido falhar, o erro fica visivel: nunca se retira
  o anexo silenciosamente. O usuario pode escolher sem anexos ou anexar o contrato novamente.
- O template sem documentos nao anuncia anexos inexistentes. Arquivos novos passam pela
  mesma validacao, copia com hash e worker canonicos; nao ha upload de contrato para o ERP.
- `queue_cadastro_email` (service_role) cria uma entrega `pending` com `cadastro_id` e chave
  `cadastro-email:<cadastro>:<requestId>`. Cada clique deliberado de reenvio confirmado gera
  uma nova solicitacao, independentemente de o anterior estar enviado, pendente ou falho.
  Retransmitir a mesma intencao usa a mesma chave; ela nao pode mudar destinatario, anexos
  ou operador. O job anterior nunca e resetado, alterado nem excluido.
- A janela mostra historico, destinatario, horario, situacao e erro, com atualizacao manual.
  Enfileirado nao significa entregue: o worker existente realiza SMTP, lease e retry. Falha
  permanente exige corrigir o endereco/configuracao e solicitar novo envio. Nao ha garantia
  de entrega a endereco inexistente nem de exatamente uma entrega por SMTP.
- Publicacao exige migrations de tentativas e `20261211120000_cadastro_email_delivery.sql`,
  Edge Functions `erp-novo-usuario2`, `erp-novo-dependente`, `cadastro-email` e
  `process-contract-deliveries`, Web e nova versao Android. Nenhuma regra nova no shared/host iOS.

### Desenvolvimento local

Branch de trabalho: `feat/local-email-aceite-adesao`. Publicacao de backend, Web e Android
autorizada em 04/12/2026 apos a etapa de simulacao local. O simulador permanece isolado.

Copiar `.env.email-local.example` para `.env.email-local.local` e preencher com chave anon
exclusivamente do Supabase local. Executar `npm run dev:email-local`. Sem Supabase local,
a tela de login pode abrir, mas autenticacao e conclusao nao funcionam. Docker e necessario
para executar `supabase start`; aplicar migrations e servir functions SOMENTE no ambiente local.
ERP deve apontar para fixture/mock local e SMTP para caixa de teste local. Nao reutilizar
credenciais ERP/SMTP de producao. Os testes PGlite e Deno usam dados sinteticos.
# Simulação local sem infraestrutura

`npm run dev:simulation` inicia um formulário de teste em `http://127.0.0.1:5180`.
Esse experimento Web tem entrada e configuração Vite próprias em `simulation/`,
não carrega as variáveis `.env`, não importa o cliente Supabase e não chama APIs.
A política CSP permite conexões apenas com o próprio servidor local.

O formulario exercita a confirmacao do destinatario, o anexo original e o template interno de boas-vindas com tres tutoriais. Aceita um arquivo ficticio local, sem upload ou alteracao dos bytes. Nao gera aceite digital. Permite simular sucesso, falha ERP e falha de e-mail. Nao ha login, persistencia, SMTP ou cadastro ERP; a fila, os retries e a integridade dos snapshots sao cobertos pelos testes Deno/PGlite.
