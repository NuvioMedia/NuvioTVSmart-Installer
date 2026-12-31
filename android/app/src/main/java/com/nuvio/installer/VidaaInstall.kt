package com.nuvio.installer

import android.content.res.AssetManager
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Collections
import java.util.zip.ZipFile

/** Guided VIDAA install/removal: temporary LAN server for the TV Browser page and TV module. */
class VidaaInstall(private val assets: AssetManager, private val emit: Emit) {
    private var listener: ServerSocket? = null
    private var token = ""
    private var action = "install"
    private var version: String? = null
    private var packageFile: File? = null
    private var packageHash: String? = null
    private val state: MutableMap<String, Any?> = Collections.synchronizedMap(LinkedHashMap())
    private var lastLog = ""

    private val required = listOf(
        "service.cjs", "engine.cjs", "engine-worker.cjs", "usenet-worker.cjs",
        "usenet-provider-tune.cjs", "web/index.html", "web/nuvio.env.js", "web/app.bundle.js"
    )

    @Synchronized fun stop() {
        try { listener?.close() } catch (_: Exception) {}
        listener = null
    }

    fun state(): Map<String, Any?> = synchronized(state) { state.toMap() }

    private fun validPath(name: String): Boolean {
        if (name.isEmpty() || name.contains('\\') || name.startsWith("/")) return false
        return name.split("/").all { it.isNotEmpty() && it != "." && it != ".." }
    }

    private fun sha256(data: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

    private fun fileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun verifyPackage(file: File): Pair<String, String> {
        if (!file.isFile) throw InstallerError("VIDAA package not found")
        ZipFile(file).use { zip ->
            if (zip.getEntry("web/preview.js") != null) throw InstallerError("Guest preview cannot be installed")
            val manifestEntry = zip.getEntry("vidaa.json") ?: throw InstallerError("Missing vidaa.json")
            val manifest = try {
                JSONObject(zip.getInputStream(manifestEntry).use { it.readBytes().toString(Charsets.UTF_8) })
            } catch (_: Exception) {
                throw InstallerError("Invalid vidaa.json")
            }
            val version = manifest.optString("version")
            if (manifest.optString("platform") != "vidaa" ||
                manifest.optString("application") != "com.nuvio.tv" ||
                manifest.optInt("format") != 1 ||
                manifest.optString("entry") != "service.cjs" ||
                !Regex("^\\d+\\.\\d+\\.\\d+$").matches(version)
            ) throw InstallerError("Invalid VIDAA package manifest")
            val files = manifest.optJSONObject("files") ?: throw InstallerError("Invalid VIDAA package manifest")
            for (name in required) if (!files.has(name)) throw InstallerError("Missing VIDAA runtime file: $name")
            val seen = mutableSetOf<String>()
            val entries = zip.entries()
            while (entries.hasMoreElements()) {
                val entry = entries.nextElement()
                if (entry.isDirectory) continue
                val name = entry.name
                if (name == "vidaa.json") continue
                if (!validPath(name)) throw InstallerError("Unsafe package path: $name")
                if (!files.has(name)) throw InstallerError("Unexpected package file: $name")
                val data = zip.getInputStream(entry).use { it.readBytes() }
                if (sha256(data) != files.optString(name)) throw InstallerError("File hash mismatch: $name")
                seen.add(name)
            }
            val keys = files.keys()
            while (keys.hasNext()) {
                val name = keys.next()
                if (!validPath(name) || name == "vidaa.json") throw InstallerError("Invalid manifest path")
                if (name !in seen) throw InstallerError("Missing package file: $name")
            }
            return version to fileSha256(file)
        }
    }

    @Synchronized fun start(ip: String, requestedAction: String, pkg: File?): Map<String, Any?> {
        stop()
        val safeAction = if (requestedAction in setOf("uninstall", "logs")) requestedAction else "install"
        var ver: String? = null
        var hash: String? = null
        if (safeAction == "install") {
            if (pkg == null) throw InstallerError("A VIDAA package is required")
            val verified = verifyPackage(pkg)
            ver = verified.first
            hash = verified.second
        }
        action = safeAction
        version = ver
        packageFile = if (safeAction == "install") pkg else null
        packageHash = hash
        val bytes = ByteArray(3)
        SecureRandom().nextBytes(bytes)
        token = bytes.joinToString("") { "%02x".format(it) }
        lastLog = ""
        synchronized(state) {
            state.clear()
            state["action"] = safeAction
            state["version"] = ver ?: ""
            state["phase"] = "waiting"
            state["stage"] = "waiting"
            state["message"] = when (safeAction) {
                "logs" -> "Ready to receive the Nuvio log"
                "uninstall" -> "Ready to remove Nuvio TV"
                else -> "Ready to install Nuvio TV"
            }
            state["percent"] = 0
            state["done"] = false
            state["error"] = ""
            state["needsRestart"] = false
        }
        val server = ServerSocket(0, 8, InetAddress.getByName(ip))
        listener = server
        val port = server.localPort
        val url = "http://$ip:$port/n/$token/"
        synchronized(state) { state["url"] = url }
        Thread({
            try {
                while (!server.isClosed) {
                    val socket = server.accept()
                    Thread({
                        try { socket.use { serve(it) } } catch (_: Exception) {}
                    }, "vidaa-install-conn").apply { isDaemon = true; start() }
                }
            } catch (_: Exception) {}
        }, "vidaa-install").apply { isDaemon = true; start() }
        Thread({
            try { Thread.sleep(600_000) } catch (_: InterruptedException) { return@Thread }
            stop()
        }, "vidaa-install-expiry").apply { isDaemon = true; start() }
        return mapOf("ok" to true, "url" to url, "port" to port, "action" to safeAction, "version" to ver)
    }

    private fun log(text: String, type: String = "info") {
        if (text.isNotEmpty() && text != lastLog) {
            lastLog = text
            emit(type, text)
        }
    }

    private fun applyEvent(raw: String) {
        val event = try { JSONObject(raw) } catch (_: Exception) { throw InstallerError("Invalid event") }
        val stage = event.optString("stage")
        if (stage == "diagnose") {
            log("VIDAA diagnostics: " + (event.optJSONObject("report") ?: JSONObject()).toString().take(8000))
            return
        }
        val allowed = setOf("staging", "downloading", "verifying", "installing", "removing", "sending", "done", "error")
        if (stage !in allowed) throw InstallerError("Invalid event")
        synchronized(state) {
            if (stage == "error" || event.has("error")) {
                val message = event.optString("error").ifEmpty { event.optString("message", "Operation failed") }
                state["phase"] = "error"
                state["stage"] = "error"
                state["error"] = message.take(500)
                state["message"] = message.take(500)
                state["done"] = false
                log("VIDAA: $message", "error")
            } else if (stage == "done" || event.optBoolean("done", false)) {
                val message = event.optString("message", "Done")
                state["phase"] = "done"
                state["stage"] = "done"
                state["done"] = true
                state["error"] = ""
                state["needsRestart"] = event.optBoolean("needsRestart", true)
                if (event.optString("version").isNotEmpty()) state["version"] = event.optString("version")
                state["message"] = message.take(500)
                state["percent"] = 100
                log("VIDAA: $message", "success")
            } else {
                state["phase"] = "working"
                state["stage"] = stage
                state["error"] = ""
                if (event.has("percent")) state["percent"] = event.optInt("percent").coerceIn(0, 100)
                val message = event.optString("message", state["message"] as? String ?: "").take(500)
                state["message"] = message
                log("VIDAA: $message")
            }
        }
    }

    private fun send(out: java.io.OutputStream, status: String, type: String, body: ByteArray, head: Boolean = false) {
        val header = "HTTP/1.1 $status\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: $type\r\nContent-Length: ${body.size}\r\n\r\n"
        out.write(header.toByteArray())
        if (!head) out.write(body)
        out.flush()
    }

    private fun serve(socket: Socket) {
        socket.soTimeout = 8000
        val input = socket.getInputStream().buffered()
        val out = socket.getOutputStream()
        val header = StringBuilder()
        while (!header.endsWith("\r\n\r\n")) {
            val b = input.read()
            if (b < 0 || header.length >= 16384) return
            header.append(b.toChar())
        }
        val lines = header.toString().split("\r\n")
        val request = lines.firstOrNull()?.split(" ") ?: return send(out, "400 Bad Request", "text/plain", ByteArray(0))
        if (request.size < 2) return send(out, "400 Bad Request", "text/plain", ByteArray(0))
        val method = request[0]
        val route = request[1].substringBefore("?")
        val headers = lines.drop(1).mapNotNull {
            val i = it.indexOf(':')
            if (i > 0) it.substring(0, i).trim().lowercase() to it.substring(i + 1).trim() else null
        }.toMap()
        val prefix = "/n/$token/"
        if (!route.startsWith(prefix)) return send(out, "404 Not Found", "text/plain", ByteArray(0))
        val path = route.removePrefix(prefix)
        val head = method == "HEAD"
        fun json(value: Any, status: String = "200 OK"): Unit {
            val body = (value as? JSONObject)?.toString() ?: JSONObject.wrap(value).toString()
            send(out, status, "application/json; charset=utf-8", body.toByteArray(Charsets.UTF_8), head)
        }
        when (path) {
            "", "index.html" -> {
                if (method !in listOf("GET", "HEAD")) return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val data = assets.open("web/app/vidaa-install/index.html").use { it.readBytes() }
                send(out, "200 OK", "text/html; charset=utf-8", data, head)
            }
            "tv.js" -> {
                if (method !in listOf("GET", "HEAD")) return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val data = assets.open("web/app/vidaa-install/tv.js").use { it.readBytes() }
                send(out, "200 OK", "text/javascript; charset=utf-8", data, head)
            }
            "package.zip" -> {
                if (method !in listOf("GET", "HEAD")) return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val file = packageFile ?: return send(out, "404 Not Found", "text/plain", ByteArray(0))
                val size = file.length()
                val h = "HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: application/zip\r\nContent-Length: $size\r\n\r\n"
                out.write(h.toByteArray())
                if (!head) {
                    FileInputStream(file).use { inputFile ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = inputFile.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                        }
                    }
                }
                out.flush()
            }
            "api/config" -> {
                if (method != "GET") return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val cfg = JSONObject()
                cfg.put("action", action)
                cfg.put("version", version ?: "")
                if (action == "install") {
                    cfg.put("packageSha256", packageHash ?: "")
                    cfg.put("packageSize", packageFile?.length() ?: 0)
                } else {
                    cfg.put("packageSha256", "")
                    cfg.put("packageSize", 0)
                }
                json(cfg)
            }
            "api/state" -> {
                if (method != "GET") return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val copy = synchronized(state) { state.toMap() }
                json(JSONObject(copy))
            }
            "api/event" -> {
                if (method != "POST") return send(out, "405 Method Not Allowed", "text/plain", ByteArray(0))
                val length = headers["content-length"]?.toIntOrNull() ?: 0
                if (length !in 0..65536) return send(out, "400 Bad Request", "text/plain", ByteArray(0))
                val data = ByteArray(length)
                var offset = 0
                while (offset < length) {
                    val n = input.read(data, offset, length - offset)
                    if (n < 0) break
                    offset += n
                }
                try { applyEvent(String(data, 0, offset, Charsets.UTF_8)) } catch (_: Exception) {
                    return send(out, "400 Bad Request", "text/plain", ByteArray(0))
                }
                send(out, "200 OK", "application/json; charset=utf-8", """{"ok":true}""".toByteArray())
            }
            else -> send(out, "404 Not Found", "text/plain", ByteArray(0))
        }
    }
}
