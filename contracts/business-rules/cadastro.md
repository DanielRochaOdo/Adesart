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
