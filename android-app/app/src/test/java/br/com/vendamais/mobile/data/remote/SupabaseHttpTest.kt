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
import java.net.UnknownHostException
import kotlinx.coroutines.CancellationException

class SupabaseHttpTest {
    private val url = "https://backend.example.test/rest/v1/cadastros?id=eq.cadastro-test"
    private val json = Json

    @Test
    fun `conflitos de conclusao preservam decisao e referencia sem reenviar`() = runTest {
        val fixture = sequenceOf(
            java.io.File("../contracts/business-rules/completion-error.cases.json"),
            java.io.File("../../contracts/business-rules/completion-error.cases.json"),
        ).first { it.isFile }
        val scenarios = json.parseToJsonElement(fixture.readText()) as kotlinx.serialization.json.JsonArray
        for (scenario in scenarios) {
            val fields = scenario as kotlinx.serialization.json.JsonObject
            val raw = kotlinx.serialization.json.JsonObject(fields + ("completionAttemptId" to kotlinx.serialization.json.JsonPrimitive("attempt-test"))).toString()
            var requests = 0
            val engine = MockEngine { requests++; respond(raw, HttpStatusCode.Conflict, headersOf("sb-request-id", "request-test")) }
            HttpClient(engine).use { client ->
                val error = runCatching { client.safePost<String>(url, json) }.exceptionOrNull() as SupabaseHttpException
                assertThat(error.backendCode).isEqualTo((fields["code"] as kotlinx.serialization.json.JsonPrimitive).content)
                assertThat(error.backendMessage).isEqualTo((fields["error"] as kotlinx.serialization.json.JsonPrimitive).content)
                assertThat(error.completionAttemptId).isEqualTo("attempt-test")
                assertThat(error.message).contains("tentativa=attempt-test")
                assertThat(error.requestId).isEqualTo("request-test")
                assertThat(requests).isEqualTo(1)
            }
        }
    }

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
            assertThat(error).isInstanceOf(SupabaseTransportException::class.java)
            assertThat(error?.cause?.message).isEqualTo(original.message)
        }
        assertThat(requests).isEqualTo(1)
    }

    @Test
    fun `DNS preserva causa e referencia sem credenciais nem parametros na mensagem`() = runTest {
        var requests = 0
        val engine = MockEngine { requests++; throw UnknownHostException("backend.example.test") }
        HttpClient(engine).use { client ->
            val error = runCatching { client.safePatch<String>(url, json) }.exceptionOrNull() as SupabaseTransportException
            assertThat(error.kind).isEqualTo(TransportFailure.DNS)
            assertThat(error.requestMethod).isEqualTo("PATCH")
            assertThat(error.host).isEqualTo("backend.example.test")
            assertThat(error.endpoint).isEqualTo("/rest/v1/cadastros")
            assertThat(error.cause).isInstanceOf(UnknownHostException::class.java)
            assertThat(error.message).contains("DNS")
            assertThat(error.message).contains(error.diagnosticId)
            assertThat(error.toString()).doesNotContain("id=eq")
        }
        assertThat(requests).isEqualTo(1)
    }

    @Test
    fun `cancelamento nao vira falha de rede nem dispara recuperacao`() = runTest {
        val engine = MockEngine { throw CancellationException("cancelado") }
        HttpClient(engine).use { client ->
            val error = runCatching { client.safeGet<String>(url, json) }.exceptionOrNull()
            assertThat(error).isInstanceOf(CancellationException::class.java)
        }
    }
}
