package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Test
import java.io.IOException

class SupabaseHttpTest {
    private val url = "https://backend.example.test/rest/v1/cadastros?id=eq.cadastro-test"
    private val json = Json

    @Test
    fun `helpers enviam verbo filtro e corpo corretos uma unica vez`() = runTest {
        val methods = mutableListOf<HttpMethod>()
        val payload = buildJsonObject { put("nome", "Nome atualizado") }
        val engine = MockEngine { request ->
            methods += request.method
            assertThat(request.url.parameters["id"]).isEqualTo("eq.cadastro-test")
            assertThat((request.body as TextContent).text).isEqualTo(payload.toString())
            respond("ok")
        }
        HttpClient(engine).use { client ->
            client.safePatch<String>(url, json, payload)
            client.safePost<String>(url, json, payload)
        }
        assertThat(methods).containsExactly(HttpMethod.Patch, HttpMethod.Post).inOrder()
    }

    @Test
    fun `helper recusa override de verbo antes de qualquer requisicao`() = runTest {
        var requests = 0
        val engine = MockEngine { requests++; respond("ok") }
        HttpClient(engine).use { client ->
            val postError = runCatching {
                client.safePost<String>(url, json) { method = HttpMethod.Patch }
            }.exceptionOrNull()
            val patchError = runCatching {
                client.safePatch<String>(url, json) { method = HttpMethod.Post }
            }.exceptionOrNull()
            assertThat(postError).isInstanceOf(IllegalArgumentException::class.java)
            assertThat(patchError).isInstanceOf(IllegalArgumentException::class.java)
        }
        assertThat(requests).isEqualTo(0)
    }

    @Test
    fun `erro preserva diagnostico estruturado sem repetir requisicao`() = runTest {
        for (expectSuccess in listOf(false, true)) {
            var requests = 0
            val raw = """{"code":"23505","message":"conflito original","details":"detalhe original","hint":"orientacao original"}"""
            val engine = MockEngine {
                requests++
                respond(raw, HttpStatusCode.Conflict, headersOf("sb-request-id", "request-test"))
            }
            HttpClient(engine) { this.expectSuccess = expectSuccess }.use { client ->
                val error = runCatching { client.safePatch<String>(url, json) }.exceptionOrNull()
                assertThat(error).isInstanceOf(SupabaseHttpException::class.java)
                error as SupabaseHttpException
                assertThat(error.statusCode).isEqualTo(409)
                assertThat(error.requestMethod).isEqualTo("PATCH")
                assertThat(error.endpoint).isEqualTo("/rest/v1/cadastros")
                assertThat(error.backendCode).isEqualTo("23505")
                assertThat(error.backendMessage).isEqualTo("conflito original")
                assertThat(error.details).isEqualTo("detalhe original")
                assertThat(error.hint).isEqualTo("orientacao original")
                assertThat(error.requestId).isEqualTo("request-test")
                assertThat(error.responseBody).isEqualTo(raw)
                assertThat(error.message).contains("HTTP 409; PATCH /rest/v1/cadastros")
                assertThat(requests).isEqualTo(1)
            }
        }
    }

    @Test
    fun `erro nao JSON e HTTP 500 continuam diagnosticaveis`() = runTest {
        val raw = "upstream unavailable"
        val engine = MockEngine { respond(raw, HttpStatusCode.InternalServerError) }
        HttpClient(engine) { expectSuccess = true }.use { client ->
            val error = runCatching { client.safePost<String>(url, json) }.exceptionOrNull()
            assertThat(error).isInstanceOf(SupabaseHttpException::class.java)
            error as SupabaseHttpException
            assertThat(error.statusCode).isEqualTo(500)
            assertThat(error.responseBody).isEqualTo(raw)
            assertThat(error.backendCode).isNull()
        }
    }

    @Test
    fun `falha de rede nao repete escrita nem vira conflito de CPF`() = runTest {
        var requests = 0
        val original = IOException("conexao interrompida")
        val engine = MockEngine { requests++; throw original }
        HttpClient(engine).use { client ->
            val error = runCatching { client.safePost<String>(url, json) }.exceptionOrNull()
            // Coroutines podem copiar a excecao ao recompor a stack trace entre threads.
            assertThat(error).isInstanceOf(IOException::class.java)
            assertThat(error?.message).isEqualTo(original.message)
        }
        assertThat(requests).isEqualTo(1)
    }
}
