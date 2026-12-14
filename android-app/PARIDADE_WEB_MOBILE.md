# Paridade Web / Android

## Regra principal

O Web do repositório `Tecnologia-odonto/Adesart` é a referência funcional do produto.

O Android não mantém uma segunda versão das regras de negócio. Ele deve consumir o
mesmo backend Supabase e reproduzir o comportamento funcional definido pelo Web.

## Fonte única

- Web: `src/`
- Android: `android-app/`
- Edge Functions: `supabase/functions/`
- Migrations: `supabase/migrations/`
- Contratos funcionais: `contracts/business-rules/`

Não existe `supabase/` próprio do Android.

## O que pode ser diferente

A apresentação nativa pode ser diferente quando necessário para Android:

- navegação;
- componentes visuais;
- permissões do sistema;
- câmera/arquivos;
- ciclo de vida do app;
- armazenamento temporário local.

Essas diferenças não podem mudar a decisão de negócio.

## O que deve ser idêntico

- elegibilidade de CPF;
- continuidade de cadastro pendente;
- regras de empresa e planos;
- vendedor e adesionista;
- validações de envio;
- situação retornada pelo ERP;
- criação/reconciliação de adesão;
- upload/fila de documentos;
- permissões por perfil.

Na nova adesão, a situação e o plano são avaliados juntos pelo backend canônico:
situação em `situacoes_que_barram` e plano fora de `planos_validos` bloqueiam.
O plano 3 ativo permite recadastro enquanto configurado como válido. Web e Android
consomem `erp-check-associado` e `erp-novo-usuario2`; iOS usa o Web canônico pelo
shell compartilhado. Nenhum cliente deve bloquear só porque há vínculo ATIVO.
Os textos de Configurações > Geral descrevem essa mesma regra nos três clientes.
Os testes em `supabase/functions/_shared/cadastro-rules.test.ts` cobrem a matriz
de situações/planos, alterações de configuração, múltiplos vínculos e a distinção
entre permitir recadastro e comprovar criação no ERP.

Quando uma decisão depende do ERP, a preferência é movê-la para o backend canônico
e fazer Web e Android consumirem a resposta estruturada.

## Regra para divergências históricas

Código trazido do antigo repositório Mobile não tem precedência sobre o Web.
Uma regra existente apenas no Mobile deve ser removida ou substituída pela regra
canônica antes de ser considerada parte definitiva do produto.

Exemplo já corrigido nesta consolidação: o Android não transforma mais uma frase de
erro contendo "já cadastrado e ativo" em estado `DependenteAtivo` por conta própria.

## Contrato de login

- Os três clientes oferecem a ação acessível para mostrar/ocultar a senha durante a digitação.
- “Manter conectado neste dispositivo” vem marcado por padrão e, quando selecionado, restaura a sessão após fechar e reabrir o aplicativo/navegador.
- Desmarcado, a sessão vale somente enquanto a sessão atual do aplicativo/navegador estiver ativa; tokens não são gravados como sessão persistente.
- A senha nunca é armazenada. O controle de visibilidade não altera a credencial enviada no login.
- Web é a referência visual; iOS consome essa mesma tela via WKWebView. Android mantém componentes nativos com as mesmas cores, conteúdo, hierarquia, dimensões e estados visuais do login Web.
- O link da Política de Privacidade e o aviso de acesso restrito aparecem abaixo do formulário em todos os clientes.
- Alterações nessa tela devem atualizar este contrato e ser conferidas nas três entidades.

## Persistência de adesões existentes

Web atualiza o registro por `update(...).eq('id', id).select().single()`;
iOS usa esse mesmo Web via WKWebView. Android deve usar `safePatch` e exigir
retorno de exatamente um registro com o ID solicitado. `safePost` é exclusivo
para criação, RPCs e Edge Functions; não aceita trocar o verbo no builder.

A tag `android-store-v1.0.158-b158-20261202162646` usa o commit `ad24692`.
Nesse código, quatro atualizações usavam `safePost` com `method = Patch`.
O Ktor 2.3.12 redefinia o método para POST depois do builder, tentando inserir
outro registro. O erro de unicidade era depois ocultado por reconciliações locais.
A regressão deve ser coberta por testes do método efetivamente recebido no engine
HTTP e por testes que impeçam continuação após falha de gravação.

## Diagnóstico de timeout e DNS no Android 1.0.159

O cliente nativo usava `HttpClient(OkHttp)` sem `HttpTimeout`. O OkHttp 4.12.0
herdava leitura de 10 segundos, enquanto a Edge Function permite 45 segundos só
para a chamada ERP, além das validações, persistência e fila. Web e iOS/WKWebView
não usam esse motor HTTP. `AndroidHttpClientTest` reproduz o problema usando
servidor local com resposta após 11 segundos: o cliente antigo falha e o cliente
de produção corrigido confirma adesão e inclusão sem repetir a criação.

Também havia leitura da listagem dentro de `updateCadastroRecord`: um PATCH já
confirmado podia ser reportado como falha se o GET seguinte falhasse por DNS.
Criação, atualização e envio agora preservam sua confirmação e atualizam lista e
contadores em tarefa própria, com erro visível e sem usar dados antigos após falha.

DNS é uma falha real de resolução do nome, distinta do timeout. A captura de tela
não identifica se houve troca de rede, indisponibilidade do resolvedor ou outra
causa no dispositivo. Não foi introduzido DNS alternativo, IP fixo ou retry de
escrita. O diagnóstico de transporte preserva causa original, categoria, método,
host, endpoint sem query, duração e referência apresentada ao usuário. Os logs
de `VendaMaisApp`/`CadastroDraftTrace` incluem essa exceção e a etapa do fluxo;
se a confirmação posterior também falhar, sua causa é anexada à primeira.

A conclusão usa a resposta canônica, sem GET adicional para fabricar um cadastro
atualizado a partir de snapshot e sem enqueue alternativo. Web/iOS e Android
consomem os mesmos campos de confirmação e os mesmos casos de teste. Não houve
alteração de migrations, Edge Functions, host iOS ou gateway shared; esse gateway
não participa do envio nativo atual.

A coleta de contexto do resolvedor Android e o roteiro ADB estão documentados
em [Diagnóstico de transporte Android](../docs/DIAGNOSTICO_REDE_ANDROID.md).
Essa instrumentação não altera a decisão de negócio nem o DNS do sistema.

Referências de implementação do transporte:
- [Ktor 2.3.12 / OkHttpEngine](https://github.com/ktorio/ktor/blob/2.3.12/ktor-client/ktor-client-okhttp/jvm/src/io/ktor/client/engine/okhttp/OkHttpEngine.kt)
- [OkHttp 4.12.0 / timeouts padrão](https://github.com/square/okhttp/blob/parent-4.12.0/okhttp/src/main/kotlin/okhttp3/OkHttpClient.kt)

## Verificação automática

O workflow `Verificar paridade Android` impede:
- backend duplicado dentro de `android-app/`;
- retorno da antiga inferência textual de dependente ativo;
- uso de Edge Function inexistente no backend canônico;
- divergência dos status locais de cadastro pendente.

A paridade funcional deve ser ampliada com testes sempre que uma regra compartilhada
for alterada.

## Aceite e e-mail na conclusao interna

Web e Android permitem e-mail opcional do titular em nova adesao e inclusao; iOS utiliza o Web canonico.
Ambos os fluxos sempre exibem a modal, com o e-mail principal quando informado, permitindo corrigir e confirmar antes de concluir.
Nova adesao nunca seleciona o primeiro contato no lugar do principal. Inclusao usa o endereco do titular informado no formulario.
Marcar um telefone como principal preserva o e-mail principal nos dois clientes. No Web (tambem usado pelo iOS), carregar os contatos do cadastro e receber uma consulta de CEP nao pode apagar a selecao atual do e-mail.
Web, Android e o Web canonico do iOS enviam `titularEmail` e `titularEmailConfirmed: true` ao backend, sem encaminha-los ao payload ERP. E-mail sem confirmacao nao e enviado; a falha de preparacao e informada sem bloquear a adesao. O backend prepara
uma unica entrega por operacao e libera o envio somente ao persistir confirmacao ERP.
Aceite digital removido dos dois fluxos internos: enviam os documentos anexados pelo vendedor. Inclusao envia `emailDocuments` com os arquivos da operacao; nova adesao usa o arquivo persistido. Backend copia e verifica os arquivos antes do ERP para sobreviver a limpeza temporaria. E-mail interno omite o tutorial 04 de cartao de credito; Link publico inalterado.
`welcomeDelivery` distingue fila/erro de entrega
sem transformar uma adesao concluida em falha de cadastro. Shared/iOS nao possuem SMTP,
geracao de PDF nem regras locais de cobertura. Contrato detalhado em `contracts/business-rules/cadastro.md`.

E-mail vazio e permitido em nova adesao e inclusao: Web, Android e iOS exigem a escolha explicita de Concluir sem e-mail na modal e concluem sem envio. A resposta canonica `welcomeDelivery.status=skipped` representa dispensa, nao falha. O endereco preenchido continua exigindo validade e confirmacao.

Em Cadastradas, Web/iOS e Android usam `cadastro-email` para consultar o historico e
solicitar envio ou reenvio, inclusive apos sucesso. Destinatario editavel e anexo
opcional (documento disponivel, novo contrato ou sem anexos), usados somente no
e-mail. A autorizacao vem do JWT/RLS e a fila da RPC canonica; nenhum PATCH de cadastro
ou POST ERP faz parte dessa acao. Falha de e-mail na conclusao gera aviso para envio
posterior nessa aba. O controle de tentativas ERP permanece independente.

## Tentativas de conclusao e conflito de e-mail

Web e Android exibem a decisao estruturada e o UUID da tentativa retornados pelo
backend. Os casos `contracts/business-rules/completion-error.cases.json` sao
compartilhados pelos testes de apresentacao. HTTP 409 nao dispara retry nem rollback
local de status. Timeout de ERP e resultado desconhecido exigem verificacao canonica.
O Web consulta somente o mesmo cadastro apos perda da resposta, como o Android.
iOS recebe as mesmas regras pelo Web remoto; shared e host iOS nao decidem retries.
O controle, a revisao dos snapshots e a protecao contra concorrencia estao nas RPCs
e Edge Functions canonicas. Consulte `docs/CONTROLE_TENTATIVAS_CONCLUSAO.md`.

Conflitos legados exibem o motivo anterior e a referencia do job na propria mensagem
canonica; conflitos de resultado incerto conservam o retorno ERP ao reabrir a adesao.
Nenhum cliente libera uma nova tentativa a partir desse texto. O backend protege
inclusive versoes ja instaladas. Os casos adicionais de `completion-error.cases.json`
sao consumidos pelo Web/iOS, Android e pelo teste da resposta da Edge Function.

CEP com sete digitos nao pode chegar ao ERP. Web/iOS usam o validador puro canonico
`cadastro-address.ts`; o Android ja valida oito digitos em `validateEnderecoCepForErp`.
`cadastro-cep.cases.json` verifica essa paridade, incluindo mascara e zero inicial.
O backend valida antes do POST e permite corrigir uma preparacao nao enviada.
Shared mobile e host iOS continuam consumindo o Web remoto, sem regra adicional.

## Configuracoes Gerais: leitura obrigatoria

Web, Android e iOS usam `cadastro_config.id=1` validado, sem defaults permissivos.
O formulario so permite operacoes com configuracao valida; erros permitem tentar
novamente e preservam rascunhos/anexos. O Android atualiza ao retomar e a cada 30s
em primeiro plano no modulo, com leituras/escritas serializadas. Os links publicos
revalidam a mesma configuracao e renovam o catalogo quando planos ocultos mudam.
Lemmit envia contexto explicito; flags, anexos, situacoes, planos validos e situacoes
de empresa seguem o [contrato canonico](../contracts/business-rules/cadastro.md).
A distribuicao exige Web + Edge Functions e nova versao Android; o shell iOS recebe
o Web remoto sem alterar suas regras nativas. Nao ha migration nesta correcao.
