package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

class HolderEmailTest {
    @Test fun `email vazio permite concluir sem envio`() {
        val payload = HolderEmail.confirmedPayload(Json.parseToJsonElement("{}").jsonObject, "  ")
        assertThat(payload["titularEmail"].toString()).isEqualTo("\"\"")
        val response = Json.parseToJsonElement("""{"welcomeDelivery":{"queued":false,"status":"skipped"}}""").jsonObject
        assertThat(HolderEmail.deliveryMessage(response)).contains("sem envio de e-mail")
        assertThat(HolderEmail.deliveryMessage(response)).doesNotContain("Nao reenvie")
    }
    @Test fun `principal preenche confirmacao mas envio usa somente endereco confirmado`() {
        val contacts = Json.parseToJsonElement("""[{"tipo":"email","valor":"primeiro@example.com","principal":false},{"tipo":"email","valor":"principal@example.com","principal":true}]""")
        assertThat(HolderEmail.principal(contacts)).isEqualTo("principal@example.com")
        assertThat(HolderEmail.principal(Json.parseToJsonElement("""[{"tipo":"email","valor":"primeiro@example.com"}]"""))).isEmpty()
        val payload = HolderEmail.confirmedPayload(Json.parseToJsonElement("""{"titularEmail":"principal@example.com","dados":{"responsavelFinanceiro":{"email":"erp@example.com"}}}""").jsonObject, " Editado@example.com ")
        assertThat(payload["titularEmail"].toString()).isEqualTo("\"editado@example.com\"")
        assertThat(payload["titularEmailConfirmed"].toString()).isEqualTo("true")
        val withoutPrincipal = HolderEmail.confirmedPayload(Json.parseToJsonElement("{}").jsonObject, "digitado@example.com")
        assertThat(withoutPrincipal["titularEmail"].toString()).isEqualTo("\"digitado@example.com\"")
    }
    @Test(expected = IllegalArgumentException::class)
    fun `sem confirmacao bloqueia envio`() { HolderEmail.confirmedPayload(Json.parseToJsonElement("{}").jsonObject, null) }
    @Test fun `destinatario exige um unico email valido`() {
        for (email in listOf("", "sem-email", "a@b", "a@b.com,c@d.com", "a @b.com")) assertThat(HolderEmail.valid(email)).isFalse()
        assertThat(HolderEmail.valid(" titular@example.test ")).isTrue()
    }
    @Test fun `falha de email orienta envio em Cadastradas sem repetir adesao`() {
        val responses = listOf(
            """{"welcomeDelivery":{"queued":false,"jobId":"job-test","error":"fila indisponivel"}}""",
            """{"welcomeDelivery":{"queued":false,"error":"EMAIL_PREPARATION_TIMEOUT"}}""",
        )
        for (response in responses) {
            val message = HolderEmail.deliveryMessage(Json.parseToJsonElement(response).jsonObject)
            assertThat(message).contains("Adesao concluida")
            assertThat(message).contains("falha no envio do e-mail")
            assertThat(message).contains("aba Cadastradas")
            assertThat(message).contains("Nao reenvie o cadastro")
        }
    }
}
