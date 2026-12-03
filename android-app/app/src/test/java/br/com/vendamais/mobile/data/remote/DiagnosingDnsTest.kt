package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.Dns
import org.junit.Test
import java.net.InetAddress
import java.net.UnknownHostException

class DiagnosingDnsTest {
    @Test
    fun `sucesso usa somente resolvedor original preservando endereco e ordem`() {
        val addresses = listOf(
            InetAddress.getByAddress(ByteArray(16).also { it[15] = 1 }),
            InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)),
        )
        val lookups = mutableListOf<String>()
        val dns = DiagnosingDns(
            delegate = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    lookups += hostname
                    return addresses
                }
            },
            networkContext = { error("Nao deve coletar contexto em consultas bem-sucedidas") },
            reportFailure = { error("Nao deve registrar falha inexistente") },
        )
        assertThat(dns.lookup("backend.example.test")).isSameInstanceAs(addresses)
        assertThat(lookups).containsExactly("backend.example.test")
    }

    @Test
    fun `contexto indisponivel preserva ambas as falhas sem repetir DNS`() {
        val original = UnknownHostException("No address associated with hostname")
        val contextError = SecurityException("ACCESS_NETWORK_STATE")
        var lookups = 0
        val reported = mutableListOf<DnsResolutionException>()
        val dns = DiagnosingDns(
            delegate = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> { lookups++; throw original }
            },
            networkContext = { throw contextError },
            reportFailure = reported::add,
        )
        val failure = runCatching { dns.lookup("backend.example.test") }.exceptionOrNull() as DnsResolutionException
        assertThat(failure.cause).isSameInstanceAs(original)
        assertThat(failure.suppressed.toList()).containsExactly(contextError)
        assertThat(failure.toString()).contains("network_snapshot_failed=java.lang.SecurityException")
        assertThat(reported).containsExactly(failure)
        assertThat(lookups).isEqualTo(1)
    }

    @Test
    fun `cada falha le estado atual sem reutilizar snapshot ou referencia`() {
        var network = "wifi"
        val reported = mutableListOf<DnsResolutionException>()
        val dns = DiagnosingDns(
            delegate = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> { throw UnknownHostException(hostname) }
            },
            networkContext = { "transport=$network" },
            reportFailure = reported::add,
        )
        runCatching { dns.lookup("backend.example.test") }
        network = "cellular"
        runCatching { dns.lookup("backend.example.test") }
        assertThat(reported).hasSize(2)
        assertThat(reported[0].toString()).contains("transport=wifi")
        assertThat(reported[1].toString()).contains("transport=cellular")
        assertThat(reported[0].diagnosticId).isNotEqualTo(reported[1].diagnosticId)
    }

    @Test
    fun `engine real correlaciona falha DNS com referencia da tela sem repetir escrita`() = runBlocking {
        val original = UnknownHostException("No address associated with hostname")
        val reported = mutableListOf<DnsResolutionException>()
        val transportReported = mutableListOf<SupabaseTransportException>()
        var lookups = 0
        val dns = DiagnosingDns(
            delegate = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> { lookups++; throw original }
            },
            networkContext = { "transports=[cellular]; validated=true; private_dns_active=false" },
            reportFailure = reported::add,
        )
        createAndroidHttpClient(Json, dns, transportReported::add).use { client ->
            val failure = runCatching {
                client.safePost<String>(
                    "https://backend.example.test/functions/v1/erp-novo-usuario2?secret=hidden",
                    Json,
                    "private-payload",
                ) { awaitErpCompletion() }
            }.exceptionOrNull() as SupabaseTransportException
            assertThat(failure.kind).isEqualTo(TransportFailure.DNS)
            assertThat(failure.requestMethod).isEqualTo("POST")
            assertThat(failure.endpoint).isEqualTo("/functions/v1/erp-novo-usuario2")
            assertThat(reported).hasSize(1)
            assertThat(failure.diagnosticId).isEqualTo(reported.single().diagnosticId)
            assertThat(transportReported).containsExactly(failure)
            assertThat(transportReported.single().stackTraceToString()).contains("No address associated with hostname")
            assertThat(transportReported.single().stackTraceToString()).contains("method=POST")
            assertThat(failure.message).contains(failure.diagnosticId)
            assertThat(reported.single().cause).isSameInstanceAs(original)
            assertThat(reported.single().toString()).contains("transports=[cellular]")
            assertThat(reported.single().message).doesNotContain("transports")
            assertThat(reported.single().toString()).doesNotContain("secret")
            assertThat(reported.single().toString()).doesNotContain("private-payload")
            assertThat(failure.toString()).doesNotContain("hidden")
            assertThat(lookups).isEqualTo(1)
        }
    }
}
