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

## Verificação automática

O workflow `Verificar paridade Android` impede:
- backend duplicado dentro de `android-app/`;
- retorno da antiga inferência textual de dependente ativo;
- uso de Edge Function inexistente no backend canônico;
- divergência dos status locais de cadastro pendente.

A paridade funcional deve ser ampliada com testes sempre que uma regra compartilhada
for alterada.
