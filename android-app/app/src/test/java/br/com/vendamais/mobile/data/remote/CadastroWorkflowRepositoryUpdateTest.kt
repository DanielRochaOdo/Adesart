package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.data.auth.SavedSession
import com.google.common.truth.Truth.assertThat
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Test

class CadastroWorkflowRepositoryUpdateTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val session = SavedSession("user-test", "access-test", "refresh-test", "test@example.test")
    private val row = """[{"id":"cadastro-test","status":"incompleto","cpf":"12345678909","nome":"Nome atualizado","created_at":"2026-12-03T10:00:00Z","updated_at":"2026-12-03T10:00:00Z"}]"""

    @Test
    fun `atualizar cadastro envia PATCH ao mesmo ID e nunca INSERT`() = runTest {
        val requests = mutableListOf<HttpRequestData>()
        val engine = MockEngine { request ->
            requests += request
            respond(row, headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }
        HttpClient(engine) { install(ContentNegotiation) { json(json) } }.use { client ->
            val updated = CadastroWorkflowRepository(client, json).updateCadastro(
                session, "cadastro-test", buildJsonObject { put("nome", "Nome atualizado") },
            )

            assertThat(updated.id).isEqualTo("cadastro-test")
            assertThat(requests.map { it.method }).containsExactly(
                HttpMethod.Get, HttpMethod.Patch,
            ).inOrder()
            assertThat(requests.all { it.url.parameters["id"] == "eq.cadastro-test" }).isTrue()
        }
    }

    @Test
    fun `conflito real interrompe gravacao sem buscar outro CPF ou retornar snapshot`() = runTest {
        val requests = mutableListOf<HttpRequestData>()
        val engine = MockEngine { request ->
            requests += request
            if (request.method == HttpMethod.Get) {
                respond(row, headers = headersOf(HttpHeaders.ContentType, "application/json"))
            } else {
                respond(
                    """{"code":"23505","message":"duplicate key value violates unique constraint cadastros_cadastro_incompleto_cpf_unique_idx","details":"conflito de teste","hint":null}""",
                    HttpStatusCode.Conflict,
                    headersOf(HttpHeaders.ContentType, "application/json"),
                )
            }
        }
        HttpClient(engine) { install(ContentNegotiation) { json(json) } }.use { client ->
            val error = runCatching {
                CadastroWorkflowRepository(client, json).updateCadastro(
                    session, "cadastro-test", buildJsonObject { put("nome", "Nome atualizado") },
                )
            }.exceptionOrNull()
            assertThat(error).isInstanceOf(SupabaseHttpException::class.java)
            assertThat((error as SupabaseHttpException).backendCode).isEqualTo("23505")
            assertThat(error.requestMethod).isEqualTo("PATCH")
            assertThat(requests.map { it.method }).containsExactly(HttpMethod.Get, HttpMethod.Patch).inOrder()
            assertThat(requests.all { it.url.parameters["id"] == "eq.cadastro-test" }).isTrue()
        }
    }

    @Test
    fun `PATCH vazio ou com outro ID nao confirma gravacao`() = runTest {
        for (response in listOf("[]", row.replace("cadastro-test", "outro-cadastro"))) {
            val requests = mutableListOf<HttpMethod>()
            val engine = MockEngine { request ->
                requests += request.method
                respond(
                    if (request.method == HttpMethod.Get) row else response,
                    headers = headersOf(HttpHeaders.ContentType, "application/json"),
                )
            }
            HttpClient(engine) { install(ContentNegotiation) { json(json) } }.use { client ->
                val error = runCatching {
                    CadastroWorkflowRepository(client, json).updateCadastro(
                        session, "cadastro-test", buildJsonObject { put("nome", "Novo nome") },
                    )
                }.exceptionOrNull()
                assertThat(error).isInstanceOf(IllegalStateException::class.java)
                assertThat(error?.message).contains("Atualizacao nao confirmada")
                assertThat(requests).containsExactly(HttpMethod.Get, HttpMethod.Patch).inOrder()
            }
        }
    }

    @Test
    fun `falha de leitura da origem impede PATCH com autoria incorreta`() = runTest {
        val requests = mutableListOf<HttpMethod>()
        val engine = MockEngine { request ->
            requests += request.method
            respond("""{"code":"42501","message":"permission denied"}""", HttpStatusCode.Forbidden,
                headersOf(HttpHeaders.ContentType, "application/json"))
        }
        HttpClient(engine) { install(ContentNegotiation) { json(json) } }.use { client ->
            val error = runCatching {
                CadastroWorkflowRepository(client, json).updateCadastro(
                    session, "cadastro-test", buildJsonObject { put("nome", "Novo nome") },
                )
            }.exceptionOrNull()
            assertThat(error).isInstanceOf(SupabaseHttpException::class.java)
            assertThat(requests).containsExactly(HttpMethod.Get)
        }
    }

    @Test
    fun `atualizar pendencia de link preserva autoria e equipe`() = runTest {
        var patchedBody = ""
        val linkRow = row.replace("\"status\":", "\"link_pendencia_id\":\"link-test\",\"status\":")
        val engine = MockEngine { request ->
            if (request.method == HttpMethod.Patch) patchedBody = (request.body as TextContent).text
            respond(linkRow, headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }
        HttpClient(engine) { install(ContentNegotiation) { json(json) } }.use { client ->
            CadastroWorkflowRepository(client, json).updateCadastro(
                session, "cadastro-test", buildJsonObject {
                    put("nome", "Nome atualizado")
                    put("created_by", "outro-user")
                    put("team_id", "outra-equipe")
                },
            )
            assertThat(patchedBody).contains("Nome atualizado")
            assertThat(patchedBody).doesNotContain("created_by")
            assertThat(patchedBody).doesNotContain("team_id")
        }
    }
}
