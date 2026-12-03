package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.BuildConfig
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.plugins.timeout
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.header
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.json.Json
import okhttp3.Dns

internal object HttpTimeouts {
    const val CONNECT_MS = 15_000L
    const val REQUEST_MS = 60_000L
    // ERP: validacoes + chamada de ate 45s + persistencia/fila canonicas.
    // O cliente deve aguardar o contrato inteiro, nao o read timeout de 10s do OkHttp.
    const val ERP_MS = 180_000L
}

internal fun createAndroidHttpClient(
    json: Json,
    dns: Dns = Dns.SYSTEM,
    reportTransportFailure: ((SupabaseTransportException) -> Unit)? = null,
): HttpClient = HttpClient(OkHttp) {
    engine {
        config {
            dns(dns)
            // Nenhuma escrita pode ser repetida implicitamente pelo transporte.
            retryOnConnectionFailure(false)
        }
    }
    install(HttpTimeout) {
        connectTimeoutMillis = HttpTimeouts.CONNECT_MS
        requestTimeoutMillis = HttpTimeouts.REQUEST_MS
        socketTimeoutMillis = HttpTimeouts.REQUEST_MS
    }
    defaultRequest {
        header("X-VendaMais-Platform", "android")
        header("X-VendaMais-Version-Code", BuildConfig.VERSION_CODE.toString())
        header("X-VendaMais-Version-Name", BuildConfig.VERSION_NAME)
    }
    install(ContentNegotiation) { json(json) }
}.also { client ->
    if (reportTransportFailure != null) client.attributes.put(transportFailureReporter, reportTransportFailure)
}

internal fun HttpRequestBuilder.awaitErpCompletion() {
    timeout {
        requestTimeoutMillis = HttpTimeouts.ERP_MS
        socketTimeoutMillis = HttpTimeouts.ERP_MS
        connectTimeoutMillis = HttpTimeouts.CONNECT_MS
    }
}
