package com.nuvio.installer

import android.content.res.AssetManager
import org.json.JSONObject
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Fixed, public test fixtures only. No access to installer data or installed apps. */
class VidaaLab(private val assets: AssetManager, private val report: (String) -> Unit) {
    private var listener: ServerSocket? = null
    private val types = mapOf("remote.js" to "text/javascript", "index.html" to "text/html; charset=utf-8", "probe.js" to "text/javascript",
        "test264.mp4" to "video/mp4", "test265.mp4" to "video/mp4", "test.webm" to "video/webm")

    private val preview by lazy {
        try {
            assets.open("web/app/vidaa-probe/smart/files.json").bufferedReader().use {
                val json = JSONObject(it.readText())
                json.keys().asSequence().associateWith { key -> json.getString(key) }
            }
        } catch (_: java.io.FileNotFoundException) { emptyMap() }
    }

    private val keys = ArrayDeque<Pair<Int, Long>>()

    @Synchronized fun remote(code: Int): Boolean {
        if (listener?.isClosed != false || code !in 1..9) return false
        expireKeys()
        if (keys.size >= 8) return false
        keys.addLast(code to (android.os.SystemClock.elapsedRealtime() + 1800))
        return true
    }

    private fun expireKeys() {
        val now = android.os.SystemClock.elapsedRealtime()
        while (keys.isNotEmpty() && keys.first().second < now) keys.removeFirst()
    }

    @Synchronized fun configure(ip: String): Int {
        keys.clear()
        listener?.close()
        listener = null
        if (ip.isEmpty()) return 0
        require(ip in localIPv4Addresses())
        val server = ServerSocket(0, 8, InetAddress.getByName(ip))
        listener = server
        val pool = Executors.newFixedThreadPool(4)
        val permits = java.util.concurrent.Semaphore(4)
        val expiry = Executors.newSingleThreadScheduledExecutor()
        expiry.schedule({ server.close() }, 10, TimeUnit.MINUTES)
        Thread {
            try {
                while (!server.isClosed) {
                    val socket = server.accept()
                    if (!permits.tryAcquire()) { socket.close(); continue }
                    pool.execute {
                        try { socket.use { serve(it) } }
                        catch (_: java.io.IOException) { /* Player closed a range request. */ }
                        finally { permits.release() }
                    }
                }
            } catch (_: java.io.IOException) {
                // Closing the listener interrupts accept.
            } finally {
                expiry.shutdownNow()
                pool.shutdown()
            }
        }.start()
        return server.localPort
    }

    private fun serve(socket: Socket) {
        socket.soTimeout = 4000
        val input = socket.getInputStream().buffered()
        val out = socket.getOutputStream()
        val header = StringBuilder()
        while (!header.endsWith("\r\n\r\n")) {
            val b = input.read()
            if (b < 0 || header.length >= 8192) return
            header.append(b.toChar())
        }
        val lines = header.toString().split("\r\n")
        val request = lines.first().split(" ")
        fun respond(status: String, extra: String = "") {
            out.write("HTTP/1.1 $status\r\nConnection: close\r\nCache-Control: no-store\r\n$extra\r\n".toByteArray())
        }
        if (request.size < 2 || request[0] !in listOf("GET","HEAD")) return respond("405 Method Not Allowed")
        if (request[0] == "GET" && request[1] == "/remote" && lines.any { it.equals("X-Vidaa-Poll: 1", true) }) {
            val code = synchronized(this) {
                expireKeys()
                if (listener?.localPort == socket.localPort) keys.removeFirstOrNull()?.first ?: 0 else 0
            }
            return respond("204 No Content", "X-Vidaa-Key: $code\r\n")
        }
        if (request[0] == "GET" && request[1] == "/event") {
            val code = lines.firstOrNull { it.startsWith("X-Vidaa-Event:", true) }?.substringAfter(":")?.trim()
            if (code == null || !Regex("[0-9]{2}").matches(code)) return respond("400 Bad Request")
            synchronized(this) { if (listener?.localPort == socket.localPort) report(code) }
            return respond("204 No Content")
        }
        val name = request[1].substringBefore("?").removePrefix("/").ifEmpty { "index.html" }
        val type = types[name] ?: preview[name] ?: return respond("404 Not Found")
        val data = assets.open("web/app/vidaa-probe/$name").use { it.readBytes() }
        var start = 0
        var end = data.lastIndex
        val range = lines.firstOrNull { it.startsWith("Range:", true) }?.substringAfter(":")?.trim()
        var extra = ""
        if (range != null) {
            fun invalid() = respond("416 Range Not Satisfiable","Content-Range: bytes */${data.size}\r\n")
            val match = Regex("bytes=([0-9]*)-([0-9]*)").matchEntire(range) ?: return invalid()
            val (lo, hi) = match.destructured
            if (lo.isEmpty()) start = maxOf(0,data.size - (hi.toIntOrNull() ?: return invalid()))
            else {
                start = lo.toIntOrNull() ?: return invalid()
                if (hi.isNotEmpty()) end = minOf(end,hi.toIntOrNull() ?: return invalid())
            }
            if (start > end) return invalid()
            extra = "Content-Range: bytes $start-$end/${data.size}\r\n"
        }
        val count = end-start+1
        respond(if (range == null) "200 OK" else "206 Partial Content",
            "Content-Type: $type\r\nAccept-Ranges: bytes\r\nContent-Length: $count\r\n$extra")
        if (request[0] == "GET") out.write(data,start,count)
    }
}
