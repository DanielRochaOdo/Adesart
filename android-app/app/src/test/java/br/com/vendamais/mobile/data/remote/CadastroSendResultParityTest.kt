package br.com.vendamais.mobile.data.remote

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test
import java.io.File

class CadastroSendResultParityTest {
    @Test
    fun `Android interpreta os mesmos recibos canonicos que Web e iOS`() {
        val casesFile = generateSequence(File(System.getProperty("user.dir"))) { it.parentFile }
            .map { File(it, "contracts/business-rules/cadastro-send-result.cases.json") }
            .first { it.isFile }
        val cases = Json.parseToJsonElement(casesFile.readText()).jsonArray
        for (scenario in cases.map { it.jsonObject }) {
            val result = ErpSendOperation.cadastroResult(
                "cadastro-test", scenario.getValue("response").jsonObject,
                scenario.getValue("hasAttachment").jsonPrimitive.boolean, false,
            )
            assertWithMessage(scenario.getValue("name").toString()).that(result.persisted)
                .isEqualTo(scenario.getValue("persisted").jsonPrimitive.boolean)
            assertThat(result.attachmentQueued).isEqualTo(scenario.getValue("attachmentQueued").jsonPrimitive.boolean)
            scenario["messageContains"]?.jsonPrimitive?.content?.let { assertThat(result.message).contains(it) }
            if (!result.persisted || (scenario.getValue("hasAttachment").jsonPrimitive.boolean && !result.attachmentQueued)) {
                assertThat(result.message.lowercase()).contains("nao reenvie")
            }
        }
    }
}
