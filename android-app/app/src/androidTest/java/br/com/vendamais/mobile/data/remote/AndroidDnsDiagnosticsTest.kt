package br.com.vendamais.mobile.data.remote

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import android.util.Log
import java.net.UnknownHostException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AndroidDnsDiagnosticsTest {
    @Test
    fun dnsFailureCapturesAndroidNetworkWithoutChangingResolver() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertEquals(PackageManager.PERMISSION_GRANTED, context.checkSelfPermission(Manifest.permission.ACCESS_NETWORK_STATE))
        // .invalid e reservado para nomes inexistentes. Nenhum endpoint de negocio e chamado.
        createAndroidHttpClient(Json, androidDiagnosticDns(context), ::logAndroidNetworkFailure).use { client ->
            val failure = runCatching {
                client.safeGet<String>("https://vendamais-dns-diagnostic.invalid/diagnostic", Json)
            }.exceptionOrNull() as SupabaseTransportException
            val dnsFailure = generateSequence<Throwable>(failure) { it.cause }
                .filterIsInstance<DnsResolutionException>().first()
            assertTrue(dnsFailure.cause is UnknownHostException)
            assertTrue(dnsFailure.toString().contains("active_network="))
            assertTrue(dnsFailure.toString().contains("sdk="))
            assertTrue(failure.message!!.contains(dnsFailure.diagnosticId))
            assertFalse(dnsFailure.toString().contains("network_snapshot_failed"))
            assertFalse(failure.message!!.contains("active_network="))
            assertTrue(dnsFailure.suppressed.isEmpty())
            assertEquals("", Log.getStackTraceString(failure))
            assertTrue(failure.stackTraceToString().contains("UnknownHostException"))
        }
    }
}
