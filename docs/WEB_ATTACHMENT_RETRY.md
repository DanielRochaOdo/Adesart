# Anexos no Web: recuperação manual

Escopo: Nova adesão, Incluir dependente e Continuar inclusão, inclusive as telas Web consumidas pelo shell iOS. A solicitação é específica do Web/Chrome mobile; Android nativo e regras canônicas do backend não foram alterados.

## Comportamento

- Ao voltar da câmera ou do seletor nativo, a revalidação da mesma sessão mantém o formulário e o input montados. O evento `SIGNED_IN` recorrente do Supabase não representa uma nova entrada: o perfil continua sendo consultado, sem acionar o carregamento global que descartava a seleção. Inicialização, troca de conta e saída continuam bloqueando o acesso conforme a sessão; respostas atrasadas não podem restaurar uma identidade anterior.
- O cliente lê todos os bytes antes de liberar a seleção nativa e guarda uma cópia independente do arquivo. Uma referência ao arquivo original no provedor de fotos não é considerada uma cópia.
- O transporte utiliza `tus-js-client` e o endpoint TUS do Supabase Storage, com `retryDelays: null`. Uma falha de rede aguarda o botão **Tentar novamente**.
- Cada seleção recebe um UUID. O cache IndexedDB guarda os bytes e esse UUID; reabrir o formulário preserva a identidade da operação. A recuperação apresenta o botão, sem enviar automaticamente.
- O retry mantém o caminho do objeto. Se a transferência já terminou, uma falha ao vincular o documento ao cadastro repete somente a vinculação. Os registros de histórico Link usam a chave única existente para impedir duplicação.
- Conflito HTTP 409 exige confirmação do mesmo objeto, tamanho e MIME no servidor. Uma resposta ambígua nunca é convertida silenciosamente em sucesso nem gera outro caminho.
- Um anexo anterior permanece disponível se sua substituição falhar. A conclusão fica indisponível enquanto a nova seleção estiver pendente.
- Erros de leitura exigem nova seleção; erros conhecidos de sessão/permissão orientam corrigir o acesso. Nenhuma mensagem afirma que o arquivo foi preservado antes de sua leitura completa.
- Se o cache local falhar, os bytes disponíveis em memória continuam utilizáveis e um aviso orienta manter a tela aberta. Limpar dados do navegador ou perder essa memória sem cache pode exigir selecionar o arquivo novamente.

## Apresentação mobile

O erro permanece junto ao documento. O botão primário ocupa a largura do bloco, tem pelo menos 48 px de altura, ícone e texto. A ação secundária é trocar o arquivo. Durante a tentativa, o cliente mostra progresso e impede concorrência. Ao falhar ou mudar a altura do teclado, o bloco de ações é trazido para a área visível, respeitando preferência por movimento reduzido e reservando espaço para o rodapé.

## Verificação

`npm run test:web-attachment-retry` cobre retenção de bytes, tentativas manuais, concorrência, erro de leitura, vinculação após transferência, sessão, conflitos e recuperação de identidade. A regressão do retorno da câmera monta o `AuthProvider` com React e simula a revalidação de sessão para verificar que o formulário mantém sua instância e seleção. A integração HTTP usa servidor local e dados fictícios; não cria adesões nem envia mensagens em produção.

Não há migration, Edge Function ou nova versão Android necessária para esta mudança Web. A publicação Web entrega a alteração; a validação visual no Chrome mobile e no shell iOS deve acompanhar a liberação.
