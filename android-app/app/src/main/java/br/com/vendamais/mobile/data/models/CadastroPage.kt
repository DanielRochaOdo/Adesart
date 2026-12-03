package br.com.vendamais.mobile.data.models

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate

@Serializable
data class CadastroListFilter(
    val status: String = "pendentes",
    val busca: String = "associado",
    val nome: String = "",
    val cpf: String = "",
    val cnpj: String = "",
    val codigo: String = "",
    val tipo: String = "",
    val vendedor: String = "",
    @SerialName("status_adesao") val statusAdesao: String = "",
    val inicio: String = LocalDate.now().withDayOfMonth(1).toString(),
    val fim: String = "",
)

@Serializable
data class CadastroPage(
    val items: List<CadastroResumo>,
    @SerialName("has_more") val hasMore: Boolean,
    @SerialName("next_cursor") val nextCursor: JsonObject?,
)
