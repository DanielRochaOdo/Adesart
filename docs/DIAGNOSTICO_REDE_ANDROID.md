# Diagnostico de transporte Android

## Evidencias e limite do diagnostico

Na versao 1.0.159 foram relatados erros de resolucao DNS e de timeout durante
nova adesao/inclusao de dependente, inclusive com conclusao posterior no ERP.
O relato abrange todos os aparelhos Android usados, em Wi-Fi e dados moveis.
Isso exige investigar a infraestrutura comum do cliente; nao permite atribuir
a falha a um roteador, operadora ou aparelho especifico.

O timeout de leitura de 10 segundos do OkHttp e a propagacao de erro do GET da
listagem apos uma gravacao confirmada foram reproduzidos/corrigidos. A origem
da falha DNS em campo ainda depende de captura no aparelho afetado. Resolver
o dominio no computador nao reproduz a consulta feita no Android.

## Registro no app

O cliente de producao usa `DiagnosingDns` como observador de `Dns.SYSTEM`.
Cada consulta e delegada exatamente uma vez ao resolvedor do sistema. Os
enderecos retornados, sua ordem, DNS privado e configuracao de rede permanecem
sob responsabilidade do Android. Nao existe DNS alternativo, cache proprio,
troca de rede, repeticao automatica ou conversao de erro em sucesso.

Em `UnknownHostException`, o observador registra na tag `VendaMaisNetwork`:

- referencia que tambem aparece no erro apresentado ao usuario;
- hostname consultado, duracao da consulta e excecao original, incluindo causas;
- versao do app, modelo, fabricante e versao/API do Android;
- rede ativa, transportes (Wi-Fi, celular, VPN etc.), capacidade de internet,
  validacao pelo sistema e indicacao de portal cativo;
- servidores DNS configurados, disponibilidade de IPv4/IPv6 e DNS privado.

O Android omite a stack ao usar `Log.e(tag, mensagem, throwable)` quando a
cadeia contem `UnknownHostException`. Por isso, o diagnostico formata a stack
explicitamente e registra linha a linha, incluindo a causa nativa. Os helpers
HTTP tambem registram o contexto de metodo/endpoint do erro DNS com a mesma
referencia, antes de propagar a falha. Os detalhes tecnicos ficam nos logs;
a mensagem de interface continua curta, com a referencia para suporte.

O snapshot e obtido imediatamente apos a falha e serve somente para diagnostico.
Ele nao prova qual rede estava ativa no inicio da consulta e nao controla o
fluxo de cadastro. Rede ausente, propriedades indisponiveis e API sem suporte
sao identificadas explicitamente. Se a coleta tambem falhar, sua excecao fica
anexada ao erro DNS e o log indica `network_snapshot_failed`.

`ACCESS_NETWORK_STATE` e uma permissao normal, necessaria apenas para essa
leitura; nao exige dialogo de permissao. A instrumentacao nova nao registra
headers, tokens, query strings, corpos, SSID, MAC ou enderecos locais do aparelho.
Os logs existentes do fluxo podem conter identificadores de cadastro e devem
ser tratados como material restrito de suporte.

## Coleta no aparelho

Com o aparelho afetado conectado por USB e autorizado no ADB, reproduza o aviso
e mantenha o app aberto. Execute na raiz do repositorio:

```powershell
.\android-app\scripts\capture-android-network.ps1
```

Se houver mais de um aparelho, selecione-o explicitamente:

```powershell
.\android-app\scripts\capture-android-network.ps1 -DeviceSerial SERIAL_DO_APARELHO
```

O script captura modelo/sistema/versao e logs recentes somente do processo do
app e das tags de rede/cadastro. Salva `device.txt` e `network.log` numa pasta
unica em `android-app/build/network-diagnostics/` (ignorada pelo Git). Nao
instala APK, reinicia app, altera rede, limpa buffers ou envia dados ao servidor.
Sem aparelho autorizado, app aberto ou erro de transporte no buffer, termina
com erro explicito; nao declara uma coleta vazia como diagnostico bem-sucedido.

O script tambem pode coletar os logs existentes da 1.0.159. Os campos novos de
rede e a referencia correlacionada exigem um build com esta instrumentacao.

## Como analisar

1. Localizar a referencia em `VendaMaisNetwork` e na excecao
   `SupabaseTransportException` do fluxo. Ela liga o DNS a metodo/endpoint/etapa.
2. Distinguir a requisicao de gravacao da leitura posterior da lista. Uma falha
   de leitura nao invalida a resposta de gravacao ja confirmada.
3. Comparar snapshots Wi-Fi/celular e aparelhos diferentes. Verificar DNS
   privado, VPN, rede sem validacao e causa nativa original; nao concluir a
   causa apenas pela presenca de um desses campos.
4. Para timeout, correlacionar o cadastro e a resposta persistida do backend.
   Nao repetir a escrita para testar se o primeiro envio foi efetivado.

Testes de regressao verificam delegacao unica, preservacao da resposta do DNS,
contexto novo em cada falha, preservacao de falhas de coleta e correlacao real
OkHttp/Ktor ate a mensagem do usuario, sem replay do POST.

Esta coleta e especifica da infraestrutura Android. Web/iOS, shared mobile,
contratos de negocio, Edge Functions e migrations nao sao alterados.

Referencias:

- [OkHttp 4.12.0: Dns.SYSTEM](https://github.com/square/okhttp/blob/parent-4.12.0/okhttp/src/main/kotlin/okhttp3/Dns.kt)
- [Android: ConnectivityManager](https://developer.android.com/reference/android/net/ConnectivityManager#getActiveNetwork())
- [Android: LinkProperties e DNS privado](https://developer.android.com/reference/android/net/LinkProperties#isPrivateDnsActive())
- [Android: omissao de UnknownHostException no Log](https://developer.android.com/reference/android/util/Log)
