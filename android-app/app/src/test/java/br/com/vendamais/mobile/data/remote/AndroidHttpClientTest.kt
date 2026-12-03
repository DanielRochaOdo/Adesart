package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.timeout
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Test
import java.util.concurrent.TimeUnit

class AndroidHttpClientTest {
    @Test
    fun `engine antigo falha aos 10s mas cliente de producao aguarda uma unica conclusao ERP`() = runBlocking {
        // Atraso real: MockEngine nao exercita os timeouts nativos do OkHttp.
        MockWebServer().use { server ->
            repeat(3) {
                server.enqueue(MockResponse().setHeadersDelay(11, TimeUnit.SECONDS).setBody("confirmado"))
            }
            server.start()
            val url = server.url("/functions/v1/erp-novo-usuario2").toString()
            HttpClient(OkHttp).use { oldClient ->
                createAndroidHttpClient(Json).use { client ->
                    val old = async { runCatching { oldClient.safePost<String>(url, Json) } }
                    val cadastro = async { client.safePost<String>(url, Json) { awaitErpCompletion() } }
                    val dependente = async {
                        client.safePost<String>(server.url("/functions/v1/erp-novo-dependente").toString(), Json) {
                            awaitErpCompletion()
                        }
                    }
                    val oldFailure = old.await().exceptionOrNull() as SupabaseTransportException
                    assertThat(oldFailure.kind).isEqualTo(TransportFailure.TIMEOUT)
                    assertThat(cadastro.await()).isEqualTo("confirmado")
                    assertThat(dependente.await()).isEqualTo("confirmado")
                    assertThat(server.requestCount).isEqualTo(3)
                }
            }
        }
    }

    @Test
    fun `timeout real conserva causa contexto e limite sem repetir POST`() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setHeadersDelay(2, TimeUnit.SECONDS).setBody("confirmado"))
            server.start()
            createAndroidHttpClient(Json).use { client ->
                val error = runCatching {
                    client.safePost<String>(server.url("/functions/v1/erp-novo-usuario2").toString(), Json) {
                        timeout { socketTimeoutMillis = 100; requestTimeoutMillis = 1_000 }
                    }
                }.exceptionOrNull() as SupabaseTransportException
                assertThat(error.kind).isEqualTo(TransportFailure.TIMEOUT)
                assertThat(error.endpoint).isEqualTo("/functions/v1/erp-novo-usuario2")
                assertThat(error.cause).isNotNull()
                assertThat(error.cause!!.message).contains("socket_timeout=100")
                assertThat(error.elapsedMillis).isAtLeast(90)
                assertThat(error.message).contains("nao foi confirmado")
                assertThat(server.requestCount).isEqualTo(1)
            }
        }
    }

    @Test
    fun `perda da resposta depois de receber corpo nao repete criacao`() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            server.start()
            createAndroidHttpClient(Json).use { client ->
                val error = runCatching {
                    client.safePost<String>(server.url("/functions/v1/erp-novo-dependente").toString(), Json, "payload") {
                        awaitErpCompletion()
                    }
                }.exceptionOrNull()
                assertThat(error).isInstanceOf(SupabaseTransportException::class.java)
                assertThat(server.requestCount).isEqualTo(1)
                assertThat(server.takeRequest(1, TimeUnit.SECONDS)?.body?.readUtf8()).isEqualTo("payload")
            }
        }
    }
}
