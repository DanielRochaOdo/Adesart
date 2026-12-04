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

- Nova adesao e inclusao de dependentes exigem e-mail valido do titular antes do envio ao ERP.
- Nova adesao e inclusao exibem modal antes da conclusao. Nova adesao preenche com o contato de e-mail marcado como principal (nunca o primeiro da lista); inclusao usa o e-mail do titular informado no formulario. Sem principal, a modal exige informar o endereco. Voltar/cancelar nao envia ao ERP.
- A modal permite corrigir o endereco e exige clicar em **Confirmar e concluir**. Ambos os fluxos enviam `titularEmail` e `titularEmailConfirmed: true` fora de `dados`; esses campos pertencem ao contrato Adesart e nao sao encaminhados ao ERP.
- O backend usa exclusivamente o endereco confirmado no snapshot da fila e registra `emailSource=explicit_confirmation`. O worker envia para esse mesmo snapshot.
- Titular recebe o modelo canonico de boas-vindas, com o vendedor da operacao quando vinculado. O codigo de vendedor `0` representa cadastro sem vendedor: o e-mail permanece personalizado para o titular, sem nome/botao de contato de consultor. Operador e adesionista nao substituem o vendedor. Codigos invalidos ou falhas na consulta de um vendedor informado continuam bloqueando a preparacao com erro observavel. Essa regra fica no backend compartilhado por Web, Android e iOS.
- PDF chamado **Aceite**, com o texto do template ativo do Link, titular, CPF, empresa,
  beneficiarios, valor mensal e vigencia ERP preservados no snapshot. Omite a pergunta
  interativa final e o rodape de aceite eletronico nos fluxos internos.
- O contrato/arquivo anexado pelo vendedor NAO participa desse e-mail.
- Por ora, o unico documento anexado nos fluxos internos e o Aceite. O Link publico
  preserva seu envio de coberturas. Contrato assinado segue pendente de decisao do produto.
- Clientes antigos sem confirmacao explicita recebem `HOLDER_EMAIL_CONFIRMATION_REQUIRED` antes do envio ao ERP, com orientacao para atualizar o app/pagina. Nao ha escolha automatica de contatos locais ou do ERP. O Link publico preserva seu fluxo existente.
- `contract_delivery_jobs` recebe snapshot imutavel, chave da operacao e estado `awaiting_erp`
  antes da escrita ERP. Esse estado nao e consumido pelo worker.
- A gravacao canonica da adesao (cadastros) ou da confirmacao da inclusao (api_logs) libera
  `pending` na MESMA transacao. Somente gravacoes com JWT service_role podem liberar a fila;
  PATCH autenticado do cliente nao representa confirmacao ERP.
- Repeticoes nao substituem destinatario/snapshot nem reiniciam jobs enviados. Conflito de snapshot
  exige verificacao; timeout de ERP mantem `awaiting_erp`, sem disparo nem reenvio automatico.
- `welcomeDelivery` informa `queued`, `jobId`, `status` ou `error`. Falha de e-mail nao desfaz
  conclusao ERP e nunca autoriza repetir o cadastro. Clientes exibem essa distincao.
- Worker gera o PDF, salva em `contracts/internal/<jobId>/aceite.pdf`, persiste hash e anexos,
  envia pelo mesmo SMTP e usa os retries/lease existentes. Confirmacao da fila exige a mesma lease.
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
- Jobs da primeira publicacao sem contrato sao enriquecidos apenas a partir de cadastro
  confirmado, payload ERP e catalogo salvos, com correspondencia exata dos participantes.
  Origem `persisted_cadastro_upgrade`; dados ausentes/divergentes impedem envio e geram erro.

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

O formulário exercita a validação compartilhada do e-mail, a geração canônica do
aceite e o template canônico de boas-vindas. Oferece cenários de sucesso, falha do
ERP e falha de e-mail após conclusão. Após confirmação simulada, bloqueia novo
envio até clicar em Novo teste. Os dados ficam em memória e somem ao recarregar.
O aceite baixado tem identificação SIMULACAO e nome Aceite-SIMULACAO.pdf.
Seu texto vem diretamente do contrato-base da migration do Link, preenchido
com CPF, empresa, beneficiários, valor mensal e vigência fictícios editáveis.
Reutiliza a interpolação de campos, a regra de vigência e o renderizador PDF
do Link. Na conclusão interna, o PDF omite a pergunta interativa
"Sr(a). ..., confirma?" e o rodapé de aceite eletrônico; preserva as cláusulas.
O contrato assinado anexado pelo vendedor continua fora do e-mail, aguardando
decisão explícita sobre sua inclusão.
Modelos personalizados ativos no banco não são consultados nesta simulação.

Não há login, persistência, envio SMTP ou cadastro no ERP. O simulador não testa
as telas completas, seleção/anexação de cobertura, migrations, triggers, fila,
retry ou integrações; esses pontos continuam dependentes de ambiente isolado.
Android/iOS não são alterados por este experimento local. A interpolação e o
renderizador PDF do Link foram extraídos para módulos compartilhados, sem
alterar as cláusulas ou a indicação de aceite eletrônico no fluxo público.
