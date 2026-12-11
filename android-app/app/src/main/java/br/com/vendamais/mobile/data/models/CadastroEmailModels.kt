package br.com.vendamais.mobile.data.models

import kotlinx.serialization.Serializable

@Serializable
data class CadastroEmailContext(
    val preparationError: String?,
    val suggestedEmail: String,
    val sourceJobId: String?,
    val documents: List<String>,
    val history: List<CadastroEmailHistory>,
)

@Serializable
data class CadastroEmailHistory(
    val id: String, val email: String, val status: String,
    val createdAt: String, val sentAt: String?, val error: String?,
)

@Serializable
data class CadastroEmailDelivery(val queued: Boolean, val jobId: String? = null, val status: String? = null)

@Serializable
data class CadastroEmailSendResult(val delivery: CadastroEmailDelivery, val message: String)
