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

## Paridade

Quando Web e Android precisarem de uma mesma decisão de negócio, a preferência é:

1. implementar a decisão uma única vez no backend canônico;
2. retornar resposta estruturada;
3. Web e Android apenas renderizam a decisão.

Regras duplicadas nos clientes devem ser evitadas.
