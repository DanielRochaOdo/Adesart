# Bloqueio de conclusão de adesões — 14/12/2026

## Evidência de produção

O erro da captura é `COMPLETION_LEGACY_REVIEW_REQUIRED`, originado em
`begin_internal_completion_attempt`, introduzida pela migration de 10/12 e consumida
pelos handlers publicados em 11/12. A mensagem é do backend, independente do dispositivo.

A operação `adesao:858628d8-ae2d-4996-ba7f-158ab2cb94b2` tem um job antigo,
`834d10b4-998f-41b3-9cf5-a65abacbe27c`, sem tentativa associada. Em 04/12 o ERP
respondeu quatro vezes “Usuário já possui um pré-cadastro no sistema.”, com HTTP 200
e `success=false`. Não há sucesso registrado para essa operação. Um erro posterior
`ERP_PREFLIGHT_UNAVAILABLE` sobrescreveu o diagnóstico no cadastro; a fila preservou
o retorno anterior. O novo bloqueio omitia tanto esse retorno como o UUID da fila.

Na consulta inicial havia seis adesões incompletas com filas legadas e nove tentativas
incertas (adesões e inclusão). Esses números são um retrato do incidente, não um
contador permanente. Três recusas por CPF vazio envolviam dependentes; uma adesão
confirmada também tinha dependente sem CPF. Portanto, não foi criada uma exigência
universal de CPF para menores a partir desses erros. Uma recusa por CEP continha sete
dígitos no payload, reproduzindo uma lacuna na validação Web e no backend.

## Reconciliação específica

O solicitante verificou o ERP e confirmou nesta sessão: “Sim, nenhum dos dois foi
criado”, referindo-se ao titular e ao único dependente da operação acima.
Essa verificação foi informada pelo solicitante; não foi uma consulta direta do agente
ao ERP nem uma inferência a partir de CPF ativo, texto de erro ou tempo decorrido.

Foi executada exclusivamente `resolve_internal_completion_rejection`, com a evidência
`INCIDENTE_CONCLUSAO_2026-12-14:confirmacao-do-solicitante-nesta-sessao`, identificação
do job, escopo dos dois participantes e origem `user_reported_erp_review`. A tentativa
resultante é `91456351-65a3-41c8-a82a-12c0469a1218`, em estado `rejected`.
O cadastro pode receber uma nova revisão. A ação não envia POST ao ERP, não confirma
adesão, não libera e-mail e não apaga snapshots. Outros cadastros não foram liberados.

Se o ERP voltar a recusar por pré-cadastro, a divergência precisa ser verificada no
próprio ERP, inclusive na base de pré-cadastros. A revisão não altera dados externos.

## Correção

- Migration `20261214133000_internal_completion_diagnostics.sql`: conserva o motivo
  anterior e o UUID da fila em conflitos, sem alterar as regras de autorização de envio.
- Helper compartilhado das duas Edge Functions: apresenta o motivo e uma referência
  utilizável também pelos clientes já distribuídos. Logs de bloqueio contêm código e
  UUID, sem payload, CPF, destinatário ou conteúdo de documento.
- `erp-novo-usuario2` e formulário Web/iOS: rejeitam CEP incompleto antes do envio.
  Android já possui a validação; fixtures compartilhadas verificam a paridade.
- Sem conversão automática de `codigo=3`, respostas negativas, timeouts ou erros
  de validação do ERP para `rejected`: não há garantia documentada de rollback integral.

## Validação e publicação

- 30 testes de conclusão: RPCs em PostgreSQL/PGlite, handler com ERP simulado e Web/iOS.
- 13 testes Deno do controle de tentativas e preparação de e-mail; checagem de tipos
  dos dois handlers aprovada.
- 6 testes de entrega de e-mail e 6 de configuração; build Web aprovado.
- Suíte Android completa: 76 testes, sem falhas, erros ou testes ignorados.
- Verificação estrutural de paridade aprovada (29 endpoints Android).
- Migration aplicada em produção; `erp-novo-usuario2` v62 e `erp-novo-dependente` v49
  publicados e ativos, mantendo verificação JWT.
- Teste transacional em produção, com rollback: a operação revisada aceita revisão 2;
  outra operação legada conserva motivo e referência; resultado incerto permanece
  bloqueado com seu motivo. Não houve POST ERP ou alteração persistida nesse teste.

O formulário Web é publicado pela integração Git do repositório canônico
`Tecnologia-odonto/Adesart`, branch `main`, projeto Vercel `adesart` da equipe
`tecnologia-odontos-projects`. O shell iOS recebe esse Web remoto. As proteções
do backend e os diagnósticos já atendem os clientes instalados, sem novo binário.
