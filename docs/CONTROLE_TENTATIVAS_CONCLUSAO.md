# Controle canônico das tentativas de conclusão

Nova adesão interna e inclusão interna de dependentes usam `internal_completion_attempts`.
O Link público e as pendências de Link preservam seus contratos próprios. A proteção
fica no backend; Web, Android e iOS apenas apresentam a decisão recebida.

## Estados e repetição

| Estado | Significado | Próxima tentativa |
| --- | --- | --- |
| `preparing` | Validação/preparação, sem POST ERP autorizado | Bloqueada durante 180 s; após expiração, uma revisão pode assumir. O trabalhador anterior perde a autorização de enviar. |
| `not_sent` | Preparação encerrada antes do envio | Nova revisão permitida, com validações atuais. |
| `sending` | POST autorizado e possivelmente recebido pelo ERP | Bloqueada; expiração passa para `uncertain`, nunca libera outro POST. |
| `uncertain` | Resultado sem comprovação suficiente | Requer verificação da operação no ERP. |
| `rejected` | Revisão administrativa confirmou ausência de criação | Nova revisão permitida no mesmo cadastro/operação. |
| `erp_confirmed` | ERP confirmou; conclusão canônica ainda incompleta | Bloqueia nova criação e informa necessidade de verificação. |
| `confirmed` | Confirmação canônica persistida | Devolve a resposta registrada, sem mudar destinatário ou reenviar. |

O bloqueio é adquirido numa RPC com advisory lock por operação. Cada revisão tem
um UUID próprio; somente ele autoriza a transição `preparing -> sending`. O timeout
ERP continua em 45 s. O prazo de 180 s nunca funciona como permissão para repetir
uma escrita potencialmente recebida pelo ERP.

Os snapshots de requisição e e-mail ficam preservados por revisão. A mesma revisão
não pode mudar seu snapshot. Uma revisão nova só substitui a preparação ainda não
liberada, após `not_sent` ou `rejected`. Jobs `pending`, `processing`, `retry`, `sent`
ou `failed` não podem ser reescritos. O trigger libera o e-mail somente quando a
confirmação canônica contém o UUID da mesma tentativa com estado `erp_confirmed`.
A escolha sem e-mail passa pelo mesmo controle de envio ERP.

Desde `20261211120000_cadastro_email_delivery.sql`, preparar e-mail nao e requisito
para `sending`. A tentativa conserva `email_error` e a resposta `welcomeDelivery`
informa falhas sem invalidar a adesao. O trigger exige a mesma prova canonica e
isola somente a liberacao da entrega, com diagnostico persistido. Cadastradas
permite novos envios explicitos pelo contrato `cadastro-email`, sem reutilizar
uma tentativa ERP. Anexos opcionais e destinatario sao exclusivos de cada envio.

## Recusas e resultado desconhecido

O contrato S4E atualmente consumido não fornece uma garantia documentada de rollback
integral de todos os participantes em qualquer resposta negativa. Em especial,
"já cadastrado e ativo" não prova que a tentativa não criou algum participante.
Portanto, HTTP 5xx, JSON inválido, timeout e respostas negativas sem essa garantia
ficam `uncertain`. Não inferir rejeição definitiva pelo texto, por CPF ativo, pelo
prazo decorrido ou por `last_error`. Rejeições de validação **antes** do POST encerram
a tentativa como `not_sent` e permitem corrigir os dados.

O backend mantém a reconciliação existente durante a chamada ERP. Quando ela produz
uma confirmação de sucesso, o fluxo de persistência continua canônico. Se o ERP
confirmou e a persistência falhou, o atendimento deve verificar a resposta armazenada
em `internal_completion_attempts.response_body` e concluir a persistência canônica;
nunca repetir a criação para tentar corrigir a gravação local.

## Reconciliação administrativa de recusa

`resolve_internal_completion_rejection(p_key,p_owner,p_evidence)` é exclusiva de
`service_role`. Após consultar evidência da **mesma operação** no ERP e confirmar
ausência de criação, fornecer:

```json
{
  "operationKey": "adesao:<cadastro UUID>",
  "attemptId": "<UUID da tentativa atual>",
  "noCreationConfirmed": true,
  "reference": "<referência verificável da auditoria/transação ERP>",
  "reviewedBy": "<identificação do administrador responsável>"
}
```

A RPC exige estado `uncertain`, identifica a revisão e preserva a evidência. Recusa
qualquer operação com sucesso canônico já registrado. `reviewedBy` e `reference`
não devem conter CPF, endereço de e-mail ou credenciais. Os dados de tentativa são
acessíveis somente pelo backend; não há política de leitura pública/autenticada.

Para uma fila antiga sem histórico de tentativas, a primeira chamada retorna
`COMPLETION_LEGACY_REVIEW_REQUIRED`. Depois da mesma verificação administrativa,
usar `jobId` em vez de `attemptId`; a RPC preserva o snapshot antigo e registra a
reconciliação. Não existe conversão em lote de `ERP_NOT_CONFIRMED` para rejeição.
Filas entregues não são reiniciadas. Esta implementação não altera dados históricos.

## Diagnóstico e clientes

Conflitos esperados retornam HTTP 409, mensagem em português, `code` e
`completionAttemptId` quando disponível. Códigos principais:
`COMPLETION_IN_PROGRESS`, `COMPLETION_RESULT_UNCERTAIN`, `COMPLETION_ERP_CONFIRMED`,
`COMPLETION_LEGACY_REVIEW_REQUIRED`, `COMPLETION_OWNER_CONFLICT`.

Desde `20261214133000_internal_completion_diagnostics.sql`, conflitos legados
retornam também `completionJobId` e `previousError`, quando existe motivo registrado.
A mensagem canônica inclui esse motivo e a referência do job, inclusive para versões
dos clientes que ainda não conhecem o campo novo. Tentativas `uncertain` preservam
na reabertura o erro da resposta ERP armazenada, em vez de exibir apenas o bloqueio.
O diagnóstico não muda o estado da tentativa nem comprova ausência de criação.
O motivo da fila prevalece sobre um erro posterior de pré-validação no cadastro;
na ausência dele, o erro persistido do cadastro é exibido. Nenhum sucesso é inferido.

O CEP do responsável financeiro deve conter oito dígitos. Web/iOS validam antes
de avançar para o documento; Android já aplica a mesma exigência. O handler
`erp-novo-usuario2` também valida antes de consultar/enviar ao ERP e retorna
`CADASTRO_CEP_INVALID` (422). A preparação termina como `not_sent`, permitindo
corrigir o endereço no mesmo cadastro. Uma confirmação já persistida continua
sendo devolvida antes de validar um payload de repetição desatualizado.

`changed_fields` registra nomes de campos divergentes (incluindo os do snapshot do
e-mail), sem registrar seus valores nos logs. Falhas de persistência mantêm ambas
as causas no diagnóstico e mantêm o bloqueio fechado. O cliente não faz PATCH de
`status=incompleto` ao receber uma recusa HTTP. Após perda de resposta, o Web consulta
somente o mesmo cadastro e exige confirmação ERP persistida; não procura CPF ativo
para fabricar sucesso. Android segue o mesmo contrato; iOS usa o Web canônico.

## Publicação e validação

Aplicar `20261210190000_internal_completion_attempts.sql` e depois
`20261211120000_cadastro_email_delivery.sql`. Publicar `process-contract-deliveries`
com suporte a anexos opcionais antes de disponibilizar `cadastro-email`. Publicar
também `erp-novo-usuario2` e `erp-novo-dependente`. Coordenar a publicação dos dois handlers
com uma janela sem novas conclusões e aguardar requisições antigas terminarem:
instâncias antigas não usam o novo controle. O restante das funções compartilhadas
mantém a assinatura anterior de preparação de e-mail.

Publicar Web e distribuir Android para exibir a referência e preservar o estado do
backend. O shell iOS e shared mobile não precisam de novas regras nem de novo binário.
Sem publicação, as alterações permanecem exclusivamente no repositório.

Validações: `npm run test:internal-completion-attempts`,
`npm run test:internal-completion-email`, testes Web `CadastroEmailButton.test.mjs`
e `cadastroSendResult.test.mjs`; testes Deno `internal-completion-attempt.test.ts`,
`internal-completion-email_test.ts` e `cadastro-email.test.ts`; Android `SupabaseHttpTest`,
`ErpSendOperationTest`, `CadastroEmailTest` e `CadastroSendResultParityTest`;
build Web, compilação Android, paridade estrutural e `deno check` dos quatro handlers.
