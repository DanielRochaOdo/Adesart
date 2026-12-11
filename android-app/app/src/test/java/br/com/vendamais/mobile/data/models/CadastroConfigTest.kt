package br.com.vendamais.mobile.data.models

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class CadastroConfigTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val payload = """{"id":1,"ativar_lemmit":true,"exigir_arquivo":false,
        "lemmit_dependente":false,"lemmit_inclusao_dependente":true,
        "situacoes_que_barram":[1,4,6],"planos_validos":[3,4,11,26],
        "planos_ocultos":[" 005 ","5"],"codigos_empresa_invalidos":[" 02 ","4"]}"""

    @Test fun `configuracao normaliza codigos e preserva flags independentes`() {
        val config = json.decodeFromString<CadastroConfig>(payload).validated()
        assertEquals(listOf("5"), config.planosOcultos)
        assertEquals(listOf("2", "4"), config.codigosEmpresaInvalidos)
        assertTrue(config.ativarLemmit)
        assertFalse(config.lemmitDependente)
        assertTrue(config.lemmitInclusaoDependente)
        assertFalse(config.exigirArquivo)
        assertTrue(3 in config.planosValidos)
    }

    @Test fun `campo ausente nao vira lista vazia ou flag padrao`() {
        val fields = json.parseToJsonElement(payload) as kotlinx.serialization.json.JsonObject
        fields.keys.forEach { missing ->
            val incomplete = kotlinx.serialization.json.JsonObject(fields.filterKeys { it != missing })
            assertThrows(Exception::class.java) { json.decodeFromString<CadastroConfig>(incomplete.toString()).validated() }
        }
    }

    @Test fun `listas vazias explicitas permitem reexibir plano 5`() {
        val config = json.decodeFromString<CadastroConfig>(payload).validated().copy(planosOcultos = emptyList()).validated()
        assertFalse("5" in config.planosOcultos)
        assertEquals(emptyList<Int>(), parseCadastroCodesInput(" "))
    }

    @Test fun `editor rejeita entrada parcial invalida sem descartar codigos`() {
        listOf("5,abc", "5,", "-1", "1.5", "1e2", "2147483648").forEach { value ->
            assertThrows(IllegalArgumentException::class.java) { parseCadastroCodesInput(value) }
        }
        assertEquals(listOf(5, 4), parseCadastroCodesInput(" 005, 4, 5 "))
        assertThrows(IllegalArgumentException::class.java) {
            json.decodeFromString<CadastroConfig>(payload).copy(planosOcultos = listOf("abc")).validated()
        }
    }
}
