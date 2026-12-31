package com.nuvio.installer

import android.system.ErrnoException
import android.system.OsConstants
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Streams the short-lived VIDAA log channel started from Nuvio's debug console. */
class VidaaLogs(private val report: (Map<String, Any?>) -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var connection: HttpURLConnection? = null
    private var generation = 0

    @Synchronized
    fun stop() {
        generation += 1
        job?.cancel()
        job = null
        connection?.disconnect()
        connection = null
    }

    suspend fun start(ip: String, code: String): Map<String, Any?> {
        if (!Regex("""^\d{1,3}(?:\.\d{1,3}){3}$""").matches(ip)) throw InstallerError("Enter the TV IP address.")
        if (!Regex("""^\d{6}$""").matches(code)) throw InstallerError("Enter the 6-digit code shown on the TV.")
        stop()
        val runGeneration = synchronized(this) { generation }
        var lastError: IOException? = null
        var reachable = false
        for (port in 8812..8815) {
            val conn = URL("http://$ip:$port/logs").openConnection() as HttpURLConnection
            conn.connectTimeout = 5000
            conn.readTimeout = 30000
            conn.setRequestProperty("x-nuvio-log-code", code)
            conn.setRequestProperty("Accept", "application/x-ndjson")
            conn.setRequestProperty("Cache-Control", "no-store")
            val status = try {
                conn.responseCode
            } catch (error: IOException) {
                lastError = error
                // A refused port means the TV answered: only the sharing is missing.
                if (generateSequence<Throwable>(error) { it.cause }
                        .any { it is ErrnoException && it.errno == OsConstants.ECONNREFUSED }
                ) reachable = true
                conn.disconnect()
                continue
            }
            if (status == 403) {
                conn.disconnect()
                throw InstallerError("Invalid log code or sharing expired.")
            }
            if (status == 429) {
                conn.disconnect()
                throw InstallerError("Too many log connections to the TV.")
            }
            if (status != 200) {
                conn.disconnect()
                throw InstallerError("The TV refused log sharing.")
            }
            synchronized(this) {
                if (generation != runGeneration) {
                    conn.disconnect()
                    throw CancellationException()
                }
                connection = conn
                job = scope.launch {
                    var failure = ""
                    try {
                        conn.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                            while (isActive) {
                                val line = reader.readLine() ?: break
                                emitLine(line, runGeneration)
                            }
                        }
                    } catch (_: CancellationException) {
                        return@launch
                    } catch (error: Exception) {
                        if (isActive) failure = error.message ?: "TV log stream interrupted"
                    } finally {
                        conn.disconnect()
                        synchronized(this@VidaaLogs) {
                            if (connection === conn) connection = null
                            if (generation == runGeneration) {
                                report(mapOf("kind" to "done", "cancelled" to false, "error" to failure))
                            }
                        }
                    }
                }
            }
            return mapOf("ok" to true, "port" to port)
        }
        val error = InstallerError(
            if (reachable) "No active log sharing on the TV. Open Nuvio → Settings → About → Console debug → Share logs with Installer."
            else "Could not reach the TV at $ip. Check the TV IP address and that both devices are on the same network."
        )
        error.initCause(lastError)
        throw error
    }

    private fun emitLine(line: String, runGeneration: Int) {
        val text = line.trim()
        if (text.isEmpty()) return
        val json = try {
            JSONObject(text)
        } catch (_: Exception) {
            return
        }
        if (json.optString("type") == "heartbeat") return
        val message = json.opt("message") as? String ?: return
        if (message.isEmpty()) return
        val entry = mutableMapOf<String, Any?>(
            "message" to message,
            "level" to when (json.optString("level")) {
                "error" -> "error"
                "info" -> "info"
                else -> "warn"
            },
            "source" to if (json.optString("source") == "service") "service" else "app"
        )
        if (json.has("timestamp")) entry["timestamp"] = json.optLong("timestamp")
        if (json.optString("isoTime").isNotEmpty()) entry["isoTime"] = json.optString("isoTime")
        if (json.optBoolean("previous", false)) entry["previous"] = true
        if (json.optString("tag").isNotEmpty()) entry["tag"] = json.optString("tag")
        synchronized(this) {
            if (generation == runGeneration) report(mapOf("kind" to "entry", "entry" to entry))
        }
    }
}
