package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.data.auth.SavedSession
import br.com.vendamais.mobile.data.models.CadastroListFilter
import com.google.common.truth.Truth.assertThat
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.serialization.kotlinx.json.json
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import org.junit.Test

class CadastroPaginationTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private val session = SavedSession("user-test", "access-test", "refresh-test", "test@example.test")
    private fun page(id: String, more: Boolean) = """{"items":[{"id":"$id","status":"incompleto","created_at":"2026-12-01T10:00:00Z","updated_at":"2026-12-03T10:00:00Z"}],"has_more":$more,"next_cursor":{"id":"$id","updated_at":"2026-12-03T10:00:00Z"}}"""

    @Test
    fun `first page is one read and explicitly sends default filters`() = runTest {
        val requests = mutableListOf<JsonObject>()
        val filter = CadastroListFilter()
        HttpClient(MockEngine { request ->
            assertThat(request.url.encodedPath).isEqualTo("/rest/v1/rpc/get_cadastros_page_v1")
            requests += json.parseToJsonElement((request.body as TextContent).text).jsonObject
            respond(page("first", true), headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }) { install(ContentNegotiation) { json(json) } }.use { client ->
            val result = SupabaseRepository(client, json).fetchCadastrosPage(session, filter)
            assertThat(result.hasMore).isTrue()
            assertThat(requests).hasSize(1)
            assertThat(requests.single()["p_limit"]?.jsonPrimitive?.int).isEqualTo(50)
            val sent = requests.single().getValue("p_filter").jsonObject
            assertThat(sent["status"]?.jsonPrimitive?.content).isEqualTo("pendentes")
            assertThat(sent["inicio"]?.jsonPrimitive?.content).isEqualTo(filter.inicio)
        }
    }

    @Test
    fun `export follows canonical cursor and preserves filter on every page`() = runTest {
        val requests = mutableListOf<JsonObject>()
        HttpClient(MockEngine { request ->
            val body = json.parseToJsonElement((request.body as TextContent).text).jsonObject
            requests += body
            respond(page(if (requests.size == 1) "first" else "last", requests.size == 1),
                headers = headersOf(HttpHeaders.ContentType, "application/json"))
        }) { install(ContentNegotiation) { json(json) } }.use { client ->
            val rows = SupabaseRepository(client, json).exportCadastros(session, CadastroListFilter(cpf = "12345678901", inicio = ""))
            assertThat(rows.map { it.id }).containsExactly("first", "last").inOrder()
            assertThat(requests).hasSize(2)
            assertThat(requests[1]["p_after"]?.jsonObject?.get("id")?.jsonPrimitive?.content).isEqualTo("first")
            assertThat(requests[0]["p_filter"]).isEqualTo(requests[1]["p_filter"])
        }
    }

    @Test
    fun `failed second page fails export instead of returning partial rows`() = runTest {
        var calls = 0
        HttpClient(MockEngine {
            calls++
            if (calls == 1) respond(page("first", true), headers = headersOf(HttpHeaders.ContentType, "application/json"))
            else respond("""{"message":"database unavailable","code":"08006"}""", HttpStatusCode.ServiceUnavailable,
                headersOf(HttpHeaders.ContentType, "application/json"))
        }) { install(ContentNegotiation) { json(json) } }.use { client ->
            val failure = runCatching { SupabaseRepository(client, json).exportCadastros(session, CadastroListFilter()) }.exceptionOrNull()
            assertThat(failure).isInstanceOf(SupabaseHttpException::class.java)
            assertThat(calls).isEqualTo(2)
        }
    }
}
