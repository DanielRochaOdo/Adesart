/** Read a provider-backed photo before clearing the native picker selection. */
export async function retainSelectedFile(file: File): Promise<File> {
  try {
    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength !== file.size) {
      throw new Error('O arquivo não pôde ser lido integralmente.');
    }
    return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
  } catch (cause) {
    console.error('[AttachmentUpload] Falha ao ler arquivo local.', {
      name: cause instanceof Error ? cause.name : 'UnknownError',
      reason: cause instanceof Error ? cause.message : 'Falha de leitura',
    });
    throw new Error('Não foi possível acessar o arquivo selecionado. Selecione-o novamente para continuar.');
  }
}
