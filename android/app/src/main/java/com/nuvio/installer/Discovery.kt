package com.nuvio.installer

import android.content.Context
import android.net.wifi.WifiManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL

/**
 * Finds Samsung Tizen and LG webOS TVs on the local network over SSDP, then verifies every
 * candidate so unrelated UPnP devices (routers, printers, NAS) never reach the picker.
 */
object Discovery {
    private const val SSDP_HOST = "239.255.255.250"
    private const val SSDP_PORT = 1900
    private const val SAMSUNG_PORT = 8001
    private const val LG_DEV_MODE_PORT = 9922
    private val SEARCH_TARGETS = listOf(
        "urn:samsung.com:device:RemoteControlReceiver:1",
        "urn:lge-com:service:webos-second-screen:1",
        // Some Samsung firmwares answer only the generic search, so verification below does the filtering.
        "ssdp:all"
    )

    private class Entry(val ip: String, val location: String, val st: String, val usn: String)

    suspend fun discover(context: Context, timeoutMs: Long = 3500): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
        val responses = ssdpSearch(context.applicationContext, timeoutMs)
        coroutineScope {
            responses.map { (ip, entries) -> async { samsung(ip) ?: lg(entries) ?: vega(ip) } }.awaitAll()
        }.filterNotNull().sortedWith(
            compareBy<Map<String, Any?>> { if (it["brand"] == "samsung") 0 else 1 }.thenBy { ipValue(it["ip"].str()) }
        )
    }

    private suspend fun vega(ip: String): Map<String, Any?>? =
        if (vegaStatus(ip) != "ready") null
        else mapOf("brand" to "vega", "name" to "Fire TV", "model" to "Vega OS", "ip" to ip, "devMode" to true)

    /**
     * Fire TV devices ready for an install. Scans port 5555 because Vega OS may not answer SSDP.
     * shortcut: only the /24 of each local address is scanned; wider subnets need a manual IP.
     */
    suspend fun findVega(): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
        val own = localIPv4Addresses()
        val candidates = own.map { it.substringBeforeLast('.') }.distinct()
            .flatMap { subnet -> (1..254).map { "$subnet.$it" } }.filter { it !in own }
        candidates.map { ip -> async { if (tcpOpen(ip, 5555, 500)) vega(ip) else null } }.awaitAll().filterNotNull()
    }

    private fun ssdpSearch(context: Context, timeoutMs: Long): Map<String, List<Entry>> {
        val wifi = context.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = wifi?.createMulticastLock("nuvio-tv-discovery")?.apply {
            setReferenceCounted(false)
            acquire()
        }
        val result = linkedMapOf<String, MutableList<Entry>>()
        try {
            DatagramSocket(null).use { socket ->
                socket.reuseAddress = true
                socket.broadcast = true
                socket.soTimeout = 250
                socket.bind(InetSocketAddress(0))
                val address = InetAddress.getByName(SSDP_HOST)
                for (target in SEARCH_TARGETS) {
                    val message = buildSearch(target).toByteArray()
                    socket.send(DatagramPacket(message, message.size, address, SSDP_PORT))
                }
                val deadline = System.currentTimeMillis() + timeoutMs
                val buffer = ByteArray(8192)
                while (System.currentTimeMillis() < deadline) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    try {
                        socket.receive(packet)
                    } catch (_: SocketTimeoutException) {
                        continue
                    }
                    val entry = parse(String(packet.data, 0, packet.length)) ?: continue
                    val known = result[entry.ip].orEmpty()
                    if (known.none { it.location == entry.location }) {
                        result.getOrPut(entry.ip) { mutableListOf() }.add(entry)
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            try { lock?.release() } catch (_: Exception) {}
        }
        return result
    }

    private fun buildSearch(target: String) = listOf(
        "M-SEARCH * HTTP/1.1",
        "HOST: $SSDP_HOST:$SSDP_PORT",
        "MAN: \"ssdp:discover\"",
        "MX: 1",
        "ST: $target",
        "USER-AGENT: NuvioTVInstaller/1.0 UPnP/1.1",
        "",
        ""
    ).joinToString("\r\n")

    private fun parse(text: String): Entry? {
        val lines = text.split("\r\n", "\n")
        if (!lines.firstOrNull().orEmpty().startsWith("HTTP/1.1 200", ignoreCase = true)) return null
        val headers = mutableMapOf<String, String>()
        for (line in lines.drop(1)) {
            val separator = line.indexOf(':')
            if (separator > 0) headers[line.substring(0, separator).trim().lowercase()] = line.substring(separator + 1).trim()
        }
        val location = headers["location"] ?: return null
        val ip = try { URL(location).host } catch (_: Exception) { null }
        if (ip.isNullOrEmpty() || !ip.matches(Regex("""\d{1,3}(\.\d{1,3}){3}"""))) return null
        return Entry(ip, location, headers["st"].orEmpty(), headers["usn"].orEmpty())
    }

    private fun samsung(ip: String): Map<String, Any?>? = try {
        val response = Http.get("http://$ip:$SAMSUNG_PORT/api/v2/", timeoutMs = 1500)
        if (!response.ok) null else {
            val device = parseJson(response.text).asMap()["device"].asMap()
            val name = device["name"].str().trim()
            val model = device["modelName"].str().trim()
            if (name.isEmpty() && model.isEmpty()) null else mapOf(
                "brand" to "samsung",
                "name" to name.ifEmpty { "Samsung TV" },
                "model" to model,
                "ip" to ip,
                "developerIp" to device["developerIP"].str().trim()
            )
        }
    } catch (_: Exception) {
        null
    }

    private fun lg(entries: List<Entry>): Map<String, Any?>? {
        // A TV can answer several times with different descriptions; try the ones that already name
        // the webOS service first, then the rest.
        val ordered = entries.sortedByDescending { looksLikeLg(it, null) }
        for (entry in ordered) {
            val description = try {
                val response = Http.get(entry.location, timeoutMs = 1500)
                if (response.ok) parseDescription(response.text) else null
            } catch (_: Exception) {
                null
            }
            if (description != null && looksLikeLg(entry, description)) {
                return mapOf(
                    "brand" to "lg",
                    "name" to description.name.ifEmpty { "LG TV" },
                    "model" to description.model,
                    "ip" to entry.ip,
                    "devMode" to tcpOpen(entry.ip, LG_DEV_MODE_PORT)
                )
            }
        }
        val named = ordered.firstOrNull { looksLikeLg(it, null) } ?: return null
        return mapOf(
            "brand" to "lg",
            "name" to "LG TV",
            "model" to "",
            "ip" to named.ip,
            "devMode" to tcpOpen(named.ip, LG_DEV_MODE_PORT)
        )
    }

    private fun looksLikeLg(entry: Entry, description: Description?): Boolean {
        val text = "${entry.st} ${entry.usn} ${description?.joinToString(" ").orEmpty()}"
        return text.contains("webos", true) || text.contains("lg electronics", true) || text.contains("lge-com", true)
    }

    private class Description(val name: String, val model: String, val manufacturer: String) {
        fun joinToString(separator: String) = listOf(name, model, manufacturer).joinToString(separator)
    }

    private fun parseDescription(xml: String) = Description(
        readTag(xml, "friendlyName"),
        readTag(xml, "modelName"),
        readTag(xml, "manufacturer")
    )

    private fun readTag(xml: String, tag: String): String {
        val match = Regex("<$tag[^>]*>([\\s\\S]*?)</$tag>", RegexOption.IGNORE_CASE).find(xml) ?: return ""
        return decodeXml(match.groupValues[1].trim())
    }

    private fun decodeXml(value: String) = value
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
        .replace("&apos;", "'").replace(Regex("""&#(\d+);""")) { it.groupValues[1].toInt().toChar().toString() }
        .replace("&amp;", "&")

    private fun tcpOpen(ip: String, port: Int, timeoutMs: Int = 800): Boolean = try {
        Socket().use { it.connect(InetSocketAddress(ip, port), timeoutMs); true }
    } catch (_: Exception) {
        false
    }

    private fun ipValue(ip: String) = ip.split(".").fold(0L) { value, part -> value * 256 + (part.toIntOrNull() ?: 0) }
}
