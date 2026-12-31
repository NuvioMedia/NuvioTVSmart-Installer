import Foundation

/// Streams the short-lived VIDAA log channel started from Nuvio's debug console.
@MainActor
final class VidaaLogs: NSObject, URLSessionDataDelegate {
    private let emit: ([String: Any]) -> Void
    private var session: URLSession?
    private var dataTask: URLSessionDataTask?
    private var pending: CheckedContinuation<Int, Error>?
    private var timeout: DispatchWorkItem?
    private var buffer = Data()
    private var generation = 0
    private var activeGeneration = 0
    private var activePort = 0

    init(emit: @escaping ([String: Any]) -> Void) {
        self.emit = emit
    }

    func stop() {
        generation += 1
        timeout?.cancel()
        timeout = nil
        pending?.resume(throwing: CancellationError())
        pending = nil
        dataTask?.cancel()
        dataTask = nil
        session?.invalidateAndCancel()
        session = nil
        buffer.removeAll()
    }

    func start(ip: String, code: String) async throws -> [String: Any] {
        let host = ip.trimmed
        let pin = code.trimmed
        guard host.matches("^\\d{1,3}(?:\\.\\d{1,3}){3}$") else {
            throw InstallerError("Enter the TV IP address.")
        }
        guard pin.matches("^\\d{6}$") else {
            throw InstallerError("Enter the 6-digit code shown on the TV.")
        }
        stop()
        let runGeneration = generation
        var reachable = false
        for port in 8812...8815 {
            do {
                let connected = try await connect(host: host, code: pin, port: port, runGeneration: runGeneration)
                return ["ok": true, "port": connected]
            } catch let error as InstallerError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                // A refused port means the TV answered: only the sharing is missing.
                if (error as NSError).userInfo["_kCFStreamErrorCodeKey"] as? Int == Int(ECONNREFUSED) { reachable = true }
                continue
            }
        }
        guard reachable else {
            throw InstallerError("Could not reach the TV at \(host). Check the TV IP address, that both devices are on the same Wi-Fi, and that Local Network is on for Nuvio TV Installer in iOS Settings → Privacy & Security.")
        }
        throw InstallerError("No active log sharing on the TV. Open Nuvio → Settings → About → Console debug → Share logs with Installer.")
    }

    private func connect(host: String, code: String, port: Int, runGeneration: Int) async throws -> Int {
        guard let url = URL(string: "http://\(host):\(port)/logs") else {
            throw InstallerError("Invalid TV IP address.")
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 3600
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        let current = URLSession(configuration: config, delegate: self, delegateQueue: .main)
        var request = URLRequest(url: url)
        request.setValue(code, forHTTPHeaderField: "x-nuvio-log-code")
        request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        session = current
        activeGeneration = runGeneration
        activePort = port
        buffer.removeAll(keepingCapacity: true)
        let requestTask = current.dataTask(with: request)
        dataTask = requestTask
        requestTask.resume()
        do {
            return try await withCheckedThrowingContinuation { continuation in
                pending = continuation
                let work = DispatchWorkItem { [weak self, weak current] in
                    guard let self, let current, self.session === current, self.pending != nil else { return }
                    self.pending?.resume(throwing: URLError(.timedOut))
                    self.pending = nil
                    self.dataTask = nil
                    self.session = nil
                    self.timeout = nil
                    current.invalidateAndCancel()
                }
                timeout = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: work)
            }
        } catch {
            if session === current {
                timeout?.cancel()
                timeout = nil
                dataTask = nil
                session = nil
                current.invalidateAndCancel()
            }
            throw error
        }
    }

    nonisolated func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        MainActor.assumeIsolated {
            guard session === self.session else {
                completionHandler(.cancel)
                return
            }
            timeout?.cancel()
            timeout = nil
            guard activeGeneration == generation, let http = response as? HTTPURLResponse else {
                pending?.resume(throwing: CancellationError())
                pending = nil
                dataTask.cancel()
                completionHandler(.cancel)
                return
            }
            guard http.statusCode == 200 else {
                let message: String
                switch http.statusCode {
                case 403: message = "Invalid log code or sharing expired."
                case 429: message = "Too many log connections to the TV."
                default: message = "The TV refused log sharing."
                }
                pending?.resume(throwing: InstallerError(message))
                pending = nil
                self.dataTask = nil
                self.session = nil
                completionHandler(.cancel)
                session.invalidateAndCancel()
                return
            }
            completionHandler(.allow)
            pending?.resume(returning: activePort)
            pending = nil
        }
    }

    nonisolated func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        MainActor.assumeIsolated {
            guard session === self.session, activeGeneration == generation else { return }
            buffer.append(data)
            if buffer.count > 1_048_576 {
                emit(["kind": "done", "cancelled": false, "error": "TV log stream too large"])
                stop()
                return
            }
            while let index = buffer.firstIndex(of: 10) {
                let line = Data(buffer[buffer.startIndex..<index])
                buffer.removeSubrange(buffer.startIndex...index)
                handleLine(line)
            }
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        MainActor.assumeIsolated {
            guard session === self.session else { return }
            if let waiting = pending {
                pending = nil
                timeout?.cancel()
                timeout = nil
                self.dataTask = nil
                self.session = nil
                if activeGeneration == generation {
                    waiting.resume(throwing: error ?? URLError(.cannotConnectToHost))
                } else {
                    waiting.resume(throwing: CancellationError())
                }
                session.invalidateAndCancel()
                return
            }
            guard activeGeneration == generation else {
                session.invalidateAndCancel()
                return
            }
            var failure = ""
            if let error, (error as? URLError)?.code != .cancelled {
                failure = error.localizedDescription
            }
            if !buffer.isEmpty {
                handleLine(buffer)
                buffer.removeAll()
            }
            emit(["kind": "done", "cancelled": false, "error": failure])
            dataTask = nil
            self.session = nil
            session.invalidateAndCancel()
        }
    }

    private func handleLine(_ data: Data) {
        guard let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty,
              let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              object["type"] as? String != "heartbeat",
              let message = object["message"] as? String,
              !message.isEmpty else { return }
        let level: String
        switch object["level"] as? String {
        case "error": level = "error"
        case "info": level = "info"
        default: level = "warn"
        }
        var entry: [String: Any] = [
            "message": message,
            "level": level,
            "source": object["source"] as? String == "service" ? "service" : "app"
        ]
        if let timestamp = object["timestamp"] as? NSNumber { entry["timestamp"] = timestamp }
        if let isoTime = object["isoTime"] as? String, !isoTime.isEmpty { entry["isoTime"] = isoTime }
        if object["previous"] as? Bool == true { entry["previous"] = true }
        if let tag = object["tag"] as? String, !tag.isEmpty { entry["tag"] = tag }
        emit(["kind": "entry", "entry": entry])
    }
}
