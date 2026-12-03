package br.com.vendamais.mobile.data.remote

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.util.Log
import br.com.vendamais.mobile.BuildConfig
import java.net.Inet4Address
import java.net.Inet6Address
import okhttp3.Dns

internal fun androidDiagnosticDns(context: Context): Dns = DiagnosingDns(
    delegate = Dns.SYSTEM,
    networkContext = { describeNetworkAtFailure(context.applicationContext) },
    reportFailure = ::logAndroidNetworkFailure,
)

internal fun logAndroidNetworkFailure(failure: Throwable) {
    // Log.e(tag, message, throwable) omite a stack quando encontra UnknownHostException.
    // Formatar explicitamente preserva o contexto DNS e todas as causas no Android.
    failure.stackTraceToString().lineSequence().forEach { line -> Log.e("VendaMaisNetwork", line) }
}

/** Snapshot para diagnostico, nunca usado para autorizar, bloquear ou repetir uma operacao. */
private fun describeNetworkAtFailure(context: Context): String = buildString {
    append("app=${BuildConfig.VERSION_NAME}(${BuildConfig.VERSION_CODE}); ")
    append("android=${Build.VERSION.RELEASE}; sdk=${Build.VERSION.SDK_INT}; ")
    append("device=${Build.MANUFACTURER}/${Build.MODEL}; ")
    val connectivity = checkNotNull(context.getSystemService(ConnectivityManager::class.java)) {
        "ConnectivityManager indisponivel durante diagnostico DNS"
    }
    val network = connectivity.activeNetwork
    if (network == null) {
        append("active_network=none")
        return@buildString
    }
    append("active_network=${network.networkHandle}; ")
    val capabilities = connectivity.getNetworkCapabilities(network)
    if (capabilities == null) {
        append("capabilities=unavailable; ")
    } else {
        val transports = listOf(
            "wifi" to NetworkCapabilities.TRANSPORT_WIFI,
            "cellular" to NetworkCapabilities.TRANSPORT_CELLULAR,
            "vpn" to NetworkCapabilities.TRANSPORT_VPN,
            "ethernet" to NetworkCapabilities.TRANSPORT_ETHERNET,
            "bluetooth" to NetworkCapabilities.TRANSPORT_BLUETOOTH,
        ).filter { capabilities.hasTransport(it.second) }.map { it.first }
        append("transports=$transports; ")
        append("internet=${capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)}; ")
        append("validated=${capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)}; ")
        append("captive_portal=${capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL)}; ")
    }
    val properties = connectivity.getLinkProperties(network)
    if (properties == null) {
        append("link_properties=unavailable")
    } else {
        append("dns_servers=${properties.dnsServers.map { it.hostAddress }}; ")
        append("ipv4=${properties.linkAddresses.any { it.address is Inet4Address }}; ")
        append("ipv6=${properties.linkAddresses.any { it.address is Inet6Address }}; ")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            append("private_dns_active=${properties.isPrivateDnsActive}; ")
            append("private_dns_server=${properties.privateDnsServerName}")
        } else {
            append("private_dns=unsupported_api")
        }
    }
}
