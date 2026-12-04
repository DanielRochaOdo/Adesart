package br.com.vendamais.mobile.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import br.com.vendamais.mobile.data.remote.HolderEmail
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

class HolderEmailConfirmationState {
    var initialEmail by mutableStateOf<String?>(null)
        private set
    private var pending: CancellableContinuation<String?>? = null

    suspend fun confirm(email: String): String? = suspendCancellableCoroutine { continuation ->
        if (pending != null) {
            continuation.resume(null)
        } else if (email.isBlank()) {
            continuation.resume("")
        } else {
            pending = continuation
            initialEmail = email
            continuation.invokeOnCancellation { pending = null; initialEmail = null }
        }
    }

    fun finish(email: String?) {
        val continuation = pending
        pending = null
        initialEmail = null
        if (continuation?.isActive == true) continuation.resume(email)
    }
}

@Composable
fun rememberHolderEmailConfirmation(): HolderEmailConfirmationState {
    val state = remember { HolderEmailConfirmationState() }
    DisposableEffect(state) { onDispose { state.finish(null) } }
    state.initialEmail?.let { initial ->
        var email by remember { mutableStateOf(initial) }
        AlertDialog(
            onDismissRequest = { state.finish(null) },
            title = { Text("Confirmar e-mail do titular") },
            text = {
                Column {
                    Text("As boas-vindas e os documentos anexados na adesão serão enviados somente para este endereço. Confira o e-mail principal e corrija se necessário.")
                    OutlinedTextField(
                        value = email, onValueChange = { email = it },
                        label = { Text("E-mail do titular (opcional)") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        isError = email.isNotBlank() && !HolderEmail.valid(email),
                    )
                    Text("Se deixar vazio, a adesão será concluída sem envio de e-mail.")
                }
            },
            dismissButton = { TextButton(onClick = { state.finish(null) }) { Text("Voltar") } },
            confirmButton = {
                TextButton(enabled = email.isBlank() || HolderEmail.valid(email), onClick = { state.finish(email.trim().lowercase()) }) {
                    Text(if (email.isBlank()) "Concluir sem e-mail" else "Confirmar e concluir")
                }
            },
        )
    }
    return state
}
