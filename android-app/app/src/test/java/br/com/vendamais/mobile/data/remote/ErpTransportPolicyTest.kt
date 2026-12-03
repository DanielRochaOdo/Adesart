package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.data.auth.SavedSession
import com.google.common.truth.Truth.assertThat
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import org.junit.Test

@OptIn(io.ktor.util.InternalAPI::class)
class ErpTransportPolicyTest {
    private val session = SavedSession("user-test", "access-test", "refresh-test", "test@example.test")

    @Test
    fun `inclusao configura prazo completo e identidade estavel na chamada real do repositorio`() = runTest {
        var requests = 0
        val engine = MockEngine { request ->
            requests++
            val timeout = request.getCapabilityOrNull(HttpTimeout)!!
            assertThat(timeout.requestTimeoutMillis).isEqualTo(HttpTimeouts.ERP_MS)
            assertThat(timeout.socketTimeoutMillis).isEqualTo(HttpTimeouts.ERP_MS)
            assertThat(timeout.connectTimeoutMillis).isEqualTo(HttpTimeouts.CONNECT_MS)
            assertThat(request.method).isEqualTo(HttpMethod.Post)
            assertThat(request.headers["X-Idempotency-Key"]).isEqualTo("inclusao-dependente:cadastro-test")
            respond("""{"success":true,"data":{"dados":[]}}""", headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }
        HttpClient(engine) {
            install(HttpTimeout)
            install(ContentNegotiation) { json(Json) }
        }.use { client ->
            CadastroWorkflowRepository(client, Json).enviarInclusaoDependente(session, buildJsonObject {}, "cadastro-test")
        }
        assertThat(requests).isEqualTo(1)
    }

    @Test
    fun `rejeicao HTTP e cancelamento nao disparam consulta que possa mascarar o erro`() = runTest {
        for (cancel in listOf(false, true)) {
            var requests = 0
            val engine = MockEngine {
                requests++
                if (cancel) throw CancellationException("cancelado")
                respond("""{"error":"validacao recusada"}""", HttpStatusCode.UnprocessableEntity)
            }
            HttpClient(engine) { install(HttpTimeout) }.use { client ->
                val error = runCatching {
                    CadastroWorkflowRepository(client, Json).enviarInclusaoDependente(session, buildJsonObject {}, "cadastro-test")
                }.exceptionOrNull()
                assertThat(error).isInstanceOf(if (cancel) CancellationException::class.java else SupabaseHttpException::class.java)
            }
            assertThat(requests).isEqualTo(1)
        }
    }
}
