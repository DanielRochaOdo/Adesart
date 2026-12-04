package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

class HolderEmailTest {
    @Test fun `destinatario exige um unico email valido`() {
        for (email in listOf("", "sem-email", "a@b", "a@b.com,c@d.com", "a @b.com")) assertThat(HolderEmail.valid(email)).isFalse()
        assertThat(HolderEmail.valid(" titular@example.test ")).isTrue()
    }
    @Test fun `falha de email nao manda repetir adesao`() {
        val response = Json.parseToJsonElement("""{"welcomeDelivery":{"queued":false,"jobId":"job-test","error":"fila indisponivel"}}""").jsonObject
        assertThat(HolderEmail.deliveryMessage(response)).contains("Nao reenvie o cadastro")
        assertThat(HolderEmail.deliveryMessage(response)).contains("job-test")
    }
}
