package br.com.vendamais.mobile.data.remote

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

data class CadastroSendResult(
    val persisted: Boolean,
    val attachmentQueued: Boolean,
    val message: String,
)

/**
 * Contrato de envio Android = Web.
 * Uma operação tem identidade própria independente de edições no formulário.
 * Não considerar "CPF ativo" como prova de que ESTA operação foi concluída.
 */
internal object ErpSendOperation {
    fun cadastroResult(
        cadastroId: String,
        response: JsonObject,
        hasAttachment: Boolean,
        persistedAfterResponseLoss: Boolean,
    ): CadastroSendResult {
        val sync = response["canonicalSync"] as? JsonObject
        val persisted = if (sync != null) {
            sync["ok"]?.jsonPrimitive?.booleanOrNull == true &&
                sync["cadastro_id"]?.jsonPrimitive?.contentOrNull == cadastroId
        } else {
            persistedAfterResponseLoss ||
                (response["idempotent"]?.jsonPrimitive?.booleanOrNull == true &&
                    (response["reused"]?.jsonPrimitive?.booleanOrNull == true ||
                        response["repairedAttachments"]?.jsonPrimitive?.booleanOrNull == true))
        }
        val queues = response["attachmentQueues"] as? JsonArray
        val queue = response["attachmentQueue"] as? JsonObject
        val queued = if (!queues.isNullOrEmpty()) {
            queues.all { attachmentConfirmed(it as? JsonObject) }
        } else {
            attachmentConfirmed(queue)
        }
        val message = when {
            !persisted -> "O ERP confirmou a adesao, mas a persistencia do cadastro nao foi confirmada. " +
                "Nao reenvie a adesao. Solicite a verificacao do cadastro $cadastroId ao suporte." +
                (sync?.get("error")?.jsonPrimitive?.contentOrNull?.let { " Detalhe: $it" } ?: "")
            hasAttachment && !queued -> "Cadastro enviado ao ERP. O enfileiramento do documento nao foi confirmado. " +
                "Consulte a fila de anexos para o cadastro $cadastroId. Nao reenvie a adesao."
            hasAttachment -> "Cadastro enviado com sucesso ao ERP. Documento enfileirado para sincronizacao."
            else -> "Cadastro enviado com sucesso ao ERP."
        }
        return CadastroSendResult(persisted, queued, listOf(message, HolderEmail.deliveryMessage(response)).filter { it.isNotBlank() }.joinToString(" "))
    }

    private fun attachmentConfirmed(queue: JsonObject?): Boolean =
        queue?.get("queued")?.jsonPrimitive?.booleanOrNull == true ||
            queue?.get("already_processed")?.jsonPrimitive?.booleanOrNull == true

    fun cadastroKey(cadastroId: String): String =
        "cadastro:${requireId(cadastroId)}"

    fun inclusaoKey(cadastroId: String?): String =
        "inclusao-dependente:${requireId(cadastroId)}"

    fun confirmedSameCadastro(row: JsonObject?): JsonObject? {
        if (row?.get("status")?.jsonPrimitive?.contentOrNull != "enviado") return null
        val response = row["erp_response"] as? JsonObject ?: return null
        if (response["success"]?.jsonPrimitive?.booleanOrNull != true) return null
        val data = response["data"] as? JsonObject ?: return null
        val dados = data["dados"]
        if (dados == null || dados == JsonNull) return null
        return response
    }

    private fun requireId(value: String?): String =
        value?.trim()?.takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("O cadastro precisa ser salvo antes do envio ao ERP.")
}
