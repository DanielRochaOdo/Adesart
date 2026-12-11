package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.data.auth.SavedSession
import com.google.common.truth.Truth.assertThat
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpMethod
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import org.junit.Test

class CadastroEmailTest {
    @Test
    fun `envio e consulta usam apenas endpoint de email e preservam chave destinatario e anexos`() = runTest {
        val bodies = mutableListOf<JsonObject>()
        val engine = MockEngine { request ->
            assertThat(request.url.encodedPath).isEqualTo("/functions/v1/cadastro-email")
            assertThat(request.method).isEqualTo(HttpMethod.Post)
            val body = Json.parseToJsonElement((request.body as TextContent).text).jsonObject
            bodies.add(body)
            if (body["action"]?.jsonPrimitive?.content == "status") respond("""{"preparationError":null,"suggestedEmail":"a@example.test","sourceJobId":null,"documents":[],"history":[]}""", headers = headersOf("Content-Type", "application/json"))
            else respond("""{"delivery":{"queued":true,"jobId":"job-test","status":"pending"},"message":"E-mail na fila"}""", headers = headersOf("Content-Type", "application/json"))
        }
        HttpClient(engine) { install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) } }.use { client ->
            val repo = CadastroWorkflowRepository(client, Json { ignoreUnknownKeys = true })
            val session = SavedSession("user-test", "test-token", "test-refresh", "user@example.test")
            assertThat(repo.cadastroEmailContext(session, "cadastro-test").suggestedEmail).isEqualTo("a@example.test")
            val body = buildJsonObject {
                put("action", "send"); put("cadastroId", "cadastro-test"); put("requestId", "same-intent")
                put("email", "novo@example.test"); put("attachmentMode", "none"); put("documents", JsonArray(emptyList()))
            }
            repeat(2) { assertThat(repo.sendCadastroEmail(session, body).delivery.queued).isTrue() }
            assertThat(bodies.size).isEqualTo(3)
            assertThat(bodies[1]).isEqualTo(bodies[2])
            assertThat(bodies[1]["email"]?.jsonPrimitive?.content).isEqualTo("novo@example.test")
        }
    }
}
