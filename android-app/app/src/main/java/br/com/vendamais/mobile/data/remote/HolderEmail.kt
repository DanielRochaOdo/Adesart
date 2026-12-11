package br.com.vendamais.mobile.data.remote

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

object HolderEmail {
    fun principal(contacts: JsonElement?): String = (contacts as? JsonArray)
        ?.mapNotNull { it as? JsonObject }
        ?.firstOrNull { it["tipo"]?.jsonPrimitive?.contentOrNull == "email" && it["principal"]?.jsonPrimitive?.booleanOrNull == true }
        ?.get("valor")?.jsonPrimitive?.contentOrNull.orEmpty()

    fun confirmedPayload(payload: JsonObject, email: String?): JsonObject {
        require(email != null && (email.isBlank() || valid(email))) { "Confirme o e-mail do titular antes de concluir." }
        return JsonObject(payload + mapOf(
            "titularEmail" to JsonPrimitive(email.trim().lowercase()),
            "titularEmailConfirmed" to JsonPrimitive(true),
        ))
    }
    fun valid(value: String): Boolean = value.trim().length <= 254 && Regex("^[^\\s@,;<>]+@[^\\s@,;<>]+\\.[^\\s@,;<>]+$").matches(value.trim())
    fun deliveryMessage(response: JsonObject): String {
        val delivery = response["welcomeDelivery"] as? JsonObject ?: return ""
        if (delivery["status"]?.jsonPrimitive?.contentOrNull == "skipped") return "Adesão concluída sem envio de e-mail: endereço não informado. Você pode enviá-lo depois na aba Cadastradas."
        if (delivery["queued"]?.jsonPrimitive?.booleanOrNull != true) {
            return "Adesao concluida. Houve uma falha no envio do e-mail. Voce pode envia-lo depois na aba Cadastradas. Nao reenvie o cadastro."
        }
        return if (delivery["status"]?.jsonPrimitive?.contentOrNull == "sent") "E-mail enviado ao titular."
            else "E-mail do titular enfileirado para envio."
    }
}
