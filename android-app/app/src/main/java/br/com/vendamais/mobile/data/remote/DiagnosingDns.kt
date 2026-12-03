package br.com.vendamais.mobile.data.remote

import java.net.InetAddress
import java.net.UnknownHostException
import java.util.UUID
import okhttp3.Dns

internal class DnsResolutionException(
    private val hostname: String,
    private val elapsedMillis: Long,
    private val networkContext: String,
    cause: UnknownHostException,
    val diagnosticId: String = UUID.randomUUID().toString(),
) : UnknownHostException(
    "Nao foi possivel localizar o servidor (DNS). Referencia: $diagnosticId.",
) {
    init { initCause(cause) }

    override fun toString(): String =
        "${super.toString()} [host=$hostname; dns_elapsed_ms=$elapsedMillis; $networkContext]"
}

/** Observa a unica consulta do resolvedor original, sem cache, troca de DNS ou retry. */
internal class DiagnosingDns(
    private val delegate: Dns,
    private val networkContext: () -> String,
    private val reportFailure: (DnsResolutionException) -> Unit,
) : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        val startedAt = System.nanoTime()
        try {
            return delegate.lookup(hostname)
        } catch (cause: UnknownHostException) {
            val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000
            // A coleta acontece somente na falha. Sua falha tambem e registrada,
            // preservando a excecao DNS que motivou o diagnostico.
            var contextFailure: Exception? = null
            val context = try {
                networkContext()
            } catch (exception: Exception) {
                contextFailure = exception
                "network_snapshot_failed=${exception.javaClass.name}"
            }
            val failure = DnsResolutionException(hostname, elapsedMillis, context, cause)
            contextFailure?.let(failure::addSuppressed)
            reportFailure(failure)
            throw failure
        }
    }
}
