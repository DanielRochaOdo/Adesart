package br.com.vendamais.mobile.data.remote

import br.com.vendamais.mobile.AppConfig
import br.com.vendamais.mobile.data.auth.SavedSession
import io.ktor.client.HttpClient
import io.ktor.client.statement.HttpResponse
import io.ktor.client.call.body
import io.ktor.client.plugins.ResponseException
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.put
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.isSuccess
import io.ktor.http.contentType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

internal class SupabaseHttpException(
    val statusCode: Int,
    val requestMethod: String,
    val endpoint: String,
    val backendCode: String?,
    val backendMessage: String,
    val details: String?,
    val hint: String?,
    val requestId: String?,
    val responseBody: String,
    val completionAttemptId: String? = null,
) : IllegalStateException(
    "$backendMessage [HTTP $statusCode; $requestMethod $endpoint" +
        (backendCode?.let { "; codigo=$it" } ?: "") +
        (requestId?.let { "; requisicao=$it" } ?: "") +
        (completionAttemptId?.let { "; tentativa=$it" } ?: "") + "]",
)

internal fun HttpRequestBuilder.applyAuthHeaders(session: SavedSession) {
    header("apikey", AppConfig.supabaseAnonKey)
    header(HttpHeaders.Authorization, "Bearer ${session.accessToken}")
    header(HttpHeaders.Accept, "application/json")
}

internal suspend inline fun <reified T> HttpClient.safeGet(
    url: String,
    json: Json,
    crossinline builder: HttpRequestBuilder.() -> Unit = {},
): T {
    val startedAt = System.nanoTime()
    return try {
        val response = get(url, builder)
        if (!response.status.isSuccess()) throw response.toReadableException(json)
        response.body()
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Get, url, startedAt)
    }
}

// Paridade com Web: uma única tentativa por envio. HTTP 409/422 não é transitório
// e repetir POST após timeout pode duplicar operação já efetivada no ERP.
// A reconciliação é responsabilidade do fluxo, usando o mesmo cadastroId.
internal suspend inline fun <reified T> HttpClient.safePost(
    url: String,
    json: Json,
    body: Any? = null,
    crossinline builder: HttpRequestBuilder.() -> Unit = {},
): T {
    val startedAt = System.nanoTime()
    return try {
        val response = request(url) {
            method = HttpMethod.Post
            if (body != null) {
                contentType(ContentType.Application.Json)
                when (body) {
                    is JsonElement -> setBody(body.toString())
                    else -> setBody(body)
                }
            }
            builder()
            require(method == HttpMethod.Post) { "safePost exige POST. Use safePatch para atualizar registros." }
        }
        if (!response.status.isSuccess()) throw response.toReadableException(json)
        response.body()
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Post, url, startedAt)
    }
}

internal suspend inline fun <reified T> HttpClient.safePatch(
    url: String,
    json: Json,
    body: Any? = null,
    crossinline builder: HttpRequestBuilder.() -> Unit = {},
): T {
    val startedAt = System.nanoTime()
    return try {
        val response = request(url) {
            method = HttpMethod.Patch
            if (body != null) {
                contentType(ContentType.Application.Json)
                when (body) {
                    is JsonElement -> setBody(body.toString())
                    else -> setBody(body)
                }
            }
            builder()
            require(method == HttpMethod.Patch) { "safePatch exige PATCH." }
        }
        if (!response.status.isSuccess()) throw response.toReadableException(json)
        response.body()
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Patch, url, startedAt)
    }
}

internal suspend inline fun <reified T> HttpClient.safeDelete(
    url: String,
    json: Json,
    crossinline builder: HttpRequestBuilder.() -> Unit = {},
): T {
    val startedAt = System.nanoTime()
    return try {
        val response = delete(url, builder)
        if (!response.status.isSuccess()) throw response.toReadableException(json)
        response.body()
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Delete, url, startedAt)
    }
}

internal suspend fun HttpClient.safeDeleteNoContent(
    url: String,
    json: Json,
    builder: HttpRequestBuilder.() -> Unit = {},
) {
    val startedAt = System.nanoTime()
    try {
        val response = delete(url, builder)
        if (!response.status.isSuccess()) throw response.toReadableException(json)
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Delete, url, startedAt)
    }
}

internal suspend fun HttpClient.safePutBytes(
    url: String,
    json: Json,
    bytes: ByteArray,
    contentTypeValue: String,
    builder: HttpRequestBuilder.() -> Unit = {},
) {
    val startedAt = System.nanoTime()
    try {
        val response = put(url) {
            contentType(ContentType.parse(contentTypeValue))
            setBody(bytes)
            builder()
        }
        if (!response.status.isSuccess()) throw response.toReadableException(json)
    } catch (exception: ResponseException) {
        throw exception.toReadableException(json)
    } catch (exception: Exception) {
        throw reportTransportException(exception, HttpMethod.Put, url, startedAt)
    }
}

private suspend fun ResponseException.toReadableException(json: Json): SupabaseHttpException {
    return response.toReadableException(json)
}

private suspend fun HttpResponse.toReadableException(json: Json): SupabaseHttpException {
    val body = body<String>()
    val parsed = runCatching {
        json.parseToJsonElement(body)
    }.getOrNull()

    val message = when (parsed) {
        is JsonObject -> {
            parsed["message"]?.asString()
                ?: parsed["error"]?.asString()
                ?: parsed["hint"]?.asString()
                ?: parsed["details"]?.asString()
        }
        is JsonPrimitive -> parsed.content.takeIf { it.isNotBlank() }
        else -> null
    }

    val fields = parsed as? JsonObject
    return SupabaseHttpException(
        statusCode = status.value,
        requestMethod = call.request.method.value,
        endpoint = call.request.url.encodedPath,
        backendCode = fields?.get("code")?.asString(),
        backendMessage = message ?: "Backend retornou uma resposta de erro sem mensagem.",
        details = fields?.get("details")?.asString(),
        hint = fields?.get("hint")?.asString(),
        requestId = headers["sb-request-id"] ?: headers["x-request-id"],
        responseBody = body,
        completionAttemptId = fields?.get("completionAttemptId")?.asString(),
    )
}

private fun JsonElement.asString(): String? = when (this) {
    is JsonPrimitive -> contentOrNull?.takeIf { it.isNotBlank() }
    is JsonObject -> toString()
    else -> toString()
}
