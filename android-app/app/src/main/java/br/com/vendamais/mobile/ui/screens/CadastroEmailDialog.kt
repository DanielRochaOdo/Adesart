package br.com.vendamais.mobile.ui.screens

import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import br.com.vendamais.mobile.data.models.CadastroEmailContext
import br.com.vendamais.mobile.data.remote.HolderEmail
import br.com.vendamais.mobile.ui.AppViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.util.UUID

@Composable
fun CadastroEmailDialog(cadastroId: String, viewModel: AppViewModel, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<CadastroEmailContext?>(null) }
    var email by rememberSaveable { mutableStateOf("") }
    var mode by rememberSaveable { mutableStateOf("none") }
    var requestId by rememberSaveable { mutableStateOf(UUID.randomUUID().toString()) }
    var signature by rememberSaveable { mutableStateOf("") }
    var uploadedJson by rememberSaveable { mutableStateOf("[]") }
    var uploadBytes by rememberSaveable { mutableStateOf(0L) }
    var busy by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var initialized by rememberSaveable { mutableStateOf(false) }

    suspend fun refresh() {
        loading = true
        data = null
        try {
            val result = viewModel.cadastroEmailContext(cadastroId)
            data = result
            if (!initialized) {
                email = result.suggestedEmail
                mode = if (result.sourceJobId != null) "stored" else "none"
                initialized = true
            }
        } catch (failure: Exception) {
            if (failure is CancellationException) throw failure
            error = failure.message ?: "Não foi possível consultar os envios."
        } finally { loading = false }
    }
    LaunchedEffect(cadastroId) { refresh() }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) scope.launch {
            busy = true; error = null
            try {
                val documents = Json.parseToJsonElement(uploadedJson).jsonArray.toMutableList()
                require(documents.size + uris.size <= 10) { "Selecione até 10 arquivos por envio." }
                for (uri in uris) {
                    val bytes = withContext(Dispatchers.IO) {
                        context.contentResolver.openInputStream(uri)?.use { input ->
                            val output = java.io.ByteArrayOutputStream()
                            val buffer = ByteArray(8192)
                            while (output.size() <= 5 * 1024 * 1024) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                output.write(buffer, 0, count)
                            }
                            output.toByteArray()
                        }
                            ?: error("Não foi possível ler o arquivo.")
                    }
                    require(bytes.size <= 5 * 1024 * 1024 && uploadBytes + bytes.size <= 15 * 1024 * 1024) {
                        "Use até 5 MB por arquivo e 15 MB no total."
                    }
                    val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                        if (cursor.moveToFirst()) cursor.getString(0) else null
                    } ?: "Contrato"
                    val file = viewModel.uploadTempFile(name, context.contentResolver.getType(uri) ?: "application/octet-stream", bytes, "email")
                    documents.add(buildJsonObject { put("path", file.path); put("name", name) })
                    uploadedJson = JsonArray(documents).toString()
                    uploadBytes += bytes.size
                    mode = "upload"
                }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                error = failure.message ?: "Não foi possível anexar o contrato."
            } finally { busy = false }
        }
    }
    AlertDialog(
        onDismissRequest = { if (!busy) onClose() },
        title = { Text("Enviar ou reenviar e-mail") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("A adesão já está concluída. Informe o destinatário deste envio. O anexo é opcional.")
                OutlinedTextField(value = email, onValueChange = { email = it }, enabled = !busy && !loading,
                    label = { Text("E-mail do destinatário") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    isError = email.isNotBlank() && !HolderEmail.valid(email))
                TextButton(onClick = { mode = "none" }, enabled = !busy) { Text(if (mode == "none") "✓ Enviar sem anexos" else "Enviar sem anexos") }
                data?.sourceJobId?.let {
                    TextButton(onClick = { mode = "stored" }, enabled = !busy) { Text(if (mode == "stored") "✓ Usar documentos disponíveis" else "Usar documentos disponíveis") }
                    if (mode == "stored") Text(data!!.documents.joinToString(", "))
                }
                TextButton(onClick = { picker.launch(arrayOf("application/pdf", "image/jpeg", "image/png")) }, enabled = !busy) { Text("Anexar contrato") }
                val documents = Json.parseToJsonElement(uploadedJson).jsonArray
                if (documents.isNotEmpty()) {
                    TextButton(onClick = { mode = "upload" }, enabled = !busy) { Text(if (mode == "upload") "✓ Usar contratos anexados" else "Usar contratos anexados") }
                    Text(documents.joinToString(", ") { it.jsonObject.getValue("name").jsonPrimitive.content })
                    TextButton(onClick = { uploadedJson = "[]"; uploadBytes = 0; mode = "none" }, enabled = !busy) { Text("Remover anexos deste envio") }
                }
                Text("PDF, JPG ou PNG: até 5 MB por arquivo e 15 MB no total. O endereço e os anexos serão usados apenas neste envio.", style = MaterialTheme.typography.bodySmall)
                notice?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                TextButton(onClick = { scope.launch { error = null; refresh() } }, enabled = !busy && !loading) { Text("Atualizar situação dos envios") }
                data?.preparationError?.let { Text("Houve uma falha no e-mail da conclusão. Você pode solicitar um novo envio acima.\n$it", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                if (loading) Text("Consultando…")
                else if (data?.history?.isEmpty() == true) Text("Nenhum envio registrado.")
                data?.history?.forEach { job ->
                    val label = when (job.status) {
                        "sent" -> "Enviado"; "pending" -> "Na fila"; "processing" -> "Enviando"
                        "retry" -> "Nova tentativa automática agendada"; "failed" -> "Falha no envio"
                        "skipped" -> "Não solicitado"; "awaiting_erp" -> "Não liberado para envio"
                        else -> job.status
                    }
                    Text("$label · ${job.email.ifBlank { "Sem destinatário" }}", style = MaterialTheme.typography.bodySmall)
                    Text(job.sentAt ?: job.createdAt, style = MaterialTheme.typography.labelSmall)
                    job.error?.let { Text("$it\nReferência: ${job.id}", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                }
            }
        },
        dismissButton = { TextButton(onClick = onClose, enabled = !busy) { Text("Fechar") } },
        confirmButton = {
            TextButton(enabled = !busy && !loading && data != null && HolderEmail.valid(email), onClick = {
                busy = true; error = null; notice = null
                scope.launch {
                    try {
                        val payload = buildJsonObject {
                            put("action", "send"); put("cadastroId", cadastroId); put("email", email.trim().lowercase())
                            put("attachmentMode", mode)
                            if (mode == "stored") put("sourceJobId", data!!.sourceJobId)
                            put("documents", if (mode == "upload") Json.parseToJsonElement(uploadedJson) else JsonArray(emptyList()))
                        }
                        if (signature != payload.toString()) { signature = payload.toString(); requestId = UUID.randomUUID().toString() }
                        val result = viewModel.sendCadastroEmail(JsonObject(payload + ("requestId" to JsonPrimitive(requestId))))
                        notice = result.message
                        if (result.delivery.queued || result.delivery.status == "failed") { signature = ""; requestId = UUID.randomUUID().toString() }
                        refresh()
                    } catch (failure: Exception) {
                        if (failure is CancellationException) throw failure
                        error = "${failure.message}\nA adesão permanece concluída. Atualize a situação dos envios antes de tentar novamente."
                    } finally { busy = false }
                }
            }) { Text(if (busy) "Preparando…" else "Enviar e-mail") }
        },
    )
}
