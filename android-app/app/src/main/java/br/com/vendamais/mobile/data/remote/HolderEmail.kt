package br.com.vendamais.mobile.data.remote

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

object HolderEmail {
    fun valid(value: String): Boolean = value.trim().length <= 254 && Regex("^[^\\s@,;<>]+@[^\\s@,;<>]+\\.[^\\s@,;<>]+$").matches(value.trim())
    fun deliveryMessage(response: JsonObject): String {
        val delivery = response["welcomeDelivery"] as? JsonObject ?: return ""
        if (delivery["queued"]?.jsonPrimitive?.booleanOrNull != true) {
            return "A operacao foi concluida no ERP, mas o e-mail precisa de verificacao. Referencia: " +
                delivery["jobId"]?.jsonPrimitive?.contentOrNull.orEmpty() + ". " +
                delivery["error"]?.jsonPrimitive?.contentOrNull.orEmpty() + " Nao reenvie o cadastro."
        }
        return if (delivery["status"]?.jsonPrimitive?.contentOrNull == "sent") "E-mail enviado ao titular."
            else "E-mail do titular enfileirado para envio."
    }
}
