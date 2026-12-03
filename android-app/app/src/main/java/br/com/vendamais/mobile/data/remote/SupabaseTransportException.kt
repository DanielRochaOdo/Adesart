package br.com.vendamais.mobile.data.remote

import io.ktor.client.plugins.HttpRequestTimeoutException
import io.ktor.client.HttpClient
import io.ktor.http.HttpMethod
import io.ktor.http.Url
import io.ktor.util.AttributeKey
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.UUID
import kotlinx.coroutines.CancellationException

internal enum class TransportFailure { DNS, TIMEOUT, CONNECTION }

internal val transportFailureReporter =
    AttributeKey<(SupabaseTransportException) -> Unit>("VendaMaisTransportFailureReporter")

internal fun HttpClient.reportTransportException(exception: Exception, method: HttpMethod, url: String, startedAt: Long): Exception {
    val failure = exception.withTransportContext(method, url, startedAt)
    // Apenas DNS: o logger Android omite a stack desta categoria. As demais
    // falhas continuam sendo registradas pelas etapas do fluxo.
    if (failure is SupabaseTransportException && failure.kind == TransportFailure.DNS) {
        attributes.getOrNull(transportFailureReporter)?.invoke(failure)
    }
    return failure
}

/** Falha de transporte nao equivale a rejeicao da operacao pelo backend. */
internal class SupabaseTransportException(
    val kind: TransportFailure,
    val requestMethod: String,
    val host: String,
    val endpoint: String,
    val elapsedMillis: Long,
    val diagnosticId: String,
    cause: Exception,
) : IOException(
    buildString {
        append(when (kind) {
            TransportFailure.DNS -> "Nao foi possivel localizar o servidor (DNS). Verifique a conexao."
            TransportFailure.TIMEOUT -> "O servidor nao respondeu dentro do prazo."
            TransportFailure.CONNECTION -> "A conexao com o servidor foi interrompida."
        })
        if (requestMethod != "GET") {
            append(" O resultado desta etapa nao foi confirmado. Consulte o cadastro antes de reenviar.")
        }
        append(" Referencia: $diagnosticId.")
    },
    cause,
) {
    override fun toString(): String =
        "${javaClass.name}: $message [kind=$kind; method=$requestMethod; host=$host; " +
            "endpoint=$endpoint; elapsed_ms=$elapsedMillis]"
}

internal fun Exception.withTransportContext(method: HttpMethod, url: String, startedAt: Long): Exception {
    if (this is CancellationException || this is SupabaseTransportException) return this
    val causes = generateSequence<Throwable>(this) { it.cause }.take(16).toList()
    val kind = when {
        causes.any { it is UnknownHostException } -> TransportFailure.DNS
        causes.any { it is SocketTimeoutException || it is HttpRequestTimeoutException } -> TransportFailure.TIMEOUT
        this is IOException || causes.any { it is ConnectException } -> TransportFailure.CONNECTION
        else -> return this
    }
    val parsedUrl = Url(url)
    return SupabaseTransportException(
        kind = kind,
        requestMethod = method.value,
        host = parsedUrl.host,
        endpoint = parsedUrl.encodedPath,
        elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000,
        diagnosticId = causes.filterIsInstance<DnsResolutionException>().firstOrNull()?.diagnosticId
            ?: UUID.randomUUID().toString(),
        cause = this,
    )
}
