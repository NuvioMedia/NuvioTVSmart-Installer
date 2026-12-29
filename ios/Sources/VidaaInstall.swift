import Foundation
import Network

@MainActor final class VidaaInstall {
    private var listener: NWListener?
    private var pending: CheckedContinuation<Int, Error>?
    private var active = 0
    private let root: URL
    private let emit: Emit
    private var token = ""
    private var action = "install"
    private var version = ""
    private var packageURL: URL?
    private var packageHash = ""
    private var packageSize = 0
    private var state: [String: Any] = [:]
    private var lastLog = ""

    private let required = [
        "service.cjs", "engine.cjs", "engine-worker.cjs", "usenet-worker.cjs",
        "usenet-provider-tune.cjs", "web/index.html", "web/nuvio.env.js", "web/app.bundle.js"
    ]

    init(root: URL, emit: @escaping Emit) {
        self.root = root
        self.emit = emit
    }

    deinit { listener?.cancel() }

    func stop() {
        listener?.cancel()
        listener = nil
        pending?.resume(throwing: CancellationError())
        pending = nil
    }

    func stateSnapshot() -> [String: Any] { state }

    private func validPath(_ name: String) -> Bool {
        if name.isEmpty || name.contains("\\") || name.hasPrefix("/") { return false }
        return name.split(separator: "/").allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }

    private func verifyPackage(_ url: URL) throws -> (String, String) {
        guard FileManager.default.fileExists(atPath: url.path) else { throw InstallerError("VIDAA package not found") }
        let bytes = try Data(contentsOf: url)
        packageSize = bytes.count
        let entries: [ZipEntryData]
        do { entries = try Zip.read(bytes) } catch { throw InstallerError("Invalid package archive") }
        let files = entries.filter { !$0.isDirectory }
        if files.contains(where: { $0.name == "web/preview.js" }) { throw InstallerError("Guest preview cannot be installed") }
        guard let manifestEntry = files.first(where: { $0.name == "vidaa.json" }),
              let manifest = (try? JSONSerialization.jsonObject(with: manifestEntry.data)) as? [String: Any] else {
            throw InstallerError("Missing or invalid vidaa.json")
        }
        let version = manifest["version"] as? String ?? ""
        let manifestFormat = (manifest["format"] as? NSNumber)?.intValue ?? 0
        guard manifest["platform"] as? String == "vidaa",
              manifest["application"] as? String == "com.nuvio.tv",
              manifestFormat == 1,
              manifest["entry"] as? String == "service.cjs",
              version.matches(#"^\d+\.\d+\.\d+$"#),
              let hashes = manifest["files"] as? [String: Any] else {
            throw InstallerError("Invalid VIDAA package manifest")
        }
        for name in required where hashes[name] == nil { throw InstallerError("Missing VIDAA runtime file: \(name)") }
        var seen = Set<String>()
        for file in files where file.name != "vidaa.json" {
            guard validPath(file.name) else { throw InstallerError("Unsafe package path: \(file.name)") }
            guard let expected = hashes[file.name] as? String else { throw InstallerError("Unexpected package file: \(file.name)") }
            if sha256Hex(file.data) != expected { throw InstallerError("File hash mismatch: \(file.name)") }
            seen.insert(file.name)
        }
        for name in hashes.keys {
            if !validPath(name) || name == "vidaa.json" { throw InstallerError("Invalid manifest path") }
            if !seen.contains(name) { throw InstallerError("Missing package file: \(name)") }
        }
        return (version, sha256Hex(bytes))
    }

    func start(ip: String, requestedAction: String, package: URL?) async throws -> [String: Any] {
        stop()
        let safeAction = requestedAction == "uninstall" ? "uninstall" : "install"
        var verifiedVersion = ""
        var hash = ""
        if safeAction == "install" {
            guard let package else { throw InstallerError("A VIDAA package is required") }
            (verifiedVersion, hash) = try verifyPackage(package)
        }
        action = safeAction
        version = verifiedVersion
        packageURL = safeAction == "install" ? package : nil
        packageHash = hash
        packageSize = safeAction == "install" ? ((try? Data(contentsOf: package!))?.count ?? 0) : 0
        token = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(6))
        lastLog = ""
        state = [
            "action": safeAction,
            "version": verifiedVersion,
            "phase": "waiting",
            "stage": "waiting",
            "message": safeAction == "uninstall" ? "Pronto per rimuovere Nuvio TV" : "Pronto per installare Nuvio TV",
            "percent": 0,
            "done": false,
            "error": "",
            "needsRestart": false
        ]
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(ip), port: .any)
        let server = try NWListener(using: parameters)
        listener = server
        let port = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Int, Error>) in
            pending = continuation
            server.stateUpdateHandler = { [weak self, weak server] value in
                MainActor.assumeIsolated {
                    guard let self, let server, self.listener === server else { return }
                    switch value {
                    case .ready:
                        guard let raw = server.port else { self.stop(); return }
                        self.pending?.resume(returning: Int(raw.rawValue))
                        self.pending = nil
                    case .failed(let error), .waiting(let error):
                        self.pending?.resume(throwing: error)
                        self.pending = nil
                        self.stop()
                    default: break
                    }
                }
            }
            server.newConnectionHandler = { [weak self] connection in
                MainActor.assumeIsolated {
                    guard let self, self.active < 8 else { connection.cancel(); return }
                    self.active += 1
                    connection.stateUpdateHandler = { [weak self] value in
                        MainActor.assumeIsolated {
                            switch value {
                            case .cancelled, .failed:
                                self?.active = max(0, (self?.active ?? 1) - 1)
                            default: break
                            }
                        }
                    }
                    connection.start(queue: .main)
                    self.receive(connection, Data())
                    DispatchQueue.main.asyncAfter(deadline: .now() + 20) { connection.cancel() }
                }
            }
            server.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 600) { [weak self, weak server] in
                if self?.listener === server { self?.stop() }
            }
        }
        let url = "http://\(ip):\(port)/n/\(token)/"
        state["url"] = url
        return ["ok": true, "url": url, "port": port, "action": safeAction, "version": verifiedVersion]
    }

    private func log(_ text: String, _ type: String = "info") {
        if !text.isEmpty && text != lastLog {
            lastLog = text
            emit(type, text)
        }
    }

    private func applyEvent(_ body: Data) throws {
        guard let event = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else {
            throw InstallerError("Invalid event")
        }
        let stage = event["stage"] as? String ?? ""
        let allowed = Set(["staging", "downloading", "verifying", "installing", "removing", "done", "error"])
        guard allowed.contains(stage) else { throw InstallerError("Invalid event") }
        if stage == "error" || event["error"] != nil {
            let message = ((event["error"] as? String)?.isEmpty == false ? event["error"] as? String : event["message"] as? String) ?? "Operazione non riuscita"
            state["phase"] = "error"
            state["stage"] = "error"
            state["error"] = String(message.prefix(500))
            state["message"] = String(message.prefix(500))
            state["done"] = false
            log("VIDAA: \(message)", "error")
        } else if stage == "done" || (event["done"] as? Bool ?? false) {
            let message = (event["message"] as? String) ?? "Operazione completata"
            state["phase"] = "done"
            state["stage"] = "done"
            state["done"] = true
            state["error"] = ""
            state["needsRestart"] = (event["needsRestart"] as? Bool) ?? true
            if let reported = event["version"] as? String, !reported.isEmpty { state["version"] = reported }
            state["message"] = String(message.prefix(500))
            state["percent"] = 100
            log("VIDAA: \(message)", "success")
        } else {
            state["phase"] = "working"
            state["stage"] = stage
            if let percent = (event["percent"] as? NSNumber)?.intValue {
                state["percent"] = min(100, max(0, percent))
            }
            let message = String(((event["message"] as? String) ?? (state["message"] as? String) ?? "").prefix(500))
            state["message"] = message
            log("VIDAA: \(message)")
        }
    }

    private func reply(_ status: String, _ type: String, _ body: Data, head: Bool = false) -> Data {
        var result = Data("HTTP/1.1 \(status)\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\n\r\n".utf8)
        if !head { result.append(body) }
        return result
    }

    private func json(_ value: Any, status: String = "200 OK", head: Bool = false) -> Data {
        let body = (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8)
        return reply(status, "application/json; charset=utf-8", body, head: head)
    }

    private func receive(_ connection: NWConnection, _ buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, error in
            MainActor.assumeIsolated {
                guard let self, let data, error == nil, buffer.count + data.count <= 2 * 1024 * 1024 else {
                    connection.cancel()
                    return
                }
                let bytes = buffer + data
                guard let end = bytes.range(of: Data("\r\n\r\n".utf8)) else {
                    if done { connection.cancel() } else { self.receive(connection, bytes) }
                    return
                }
                let header = String(decoding: bytes[..<end.lowerBound], as: UTF8.self)
                let lines = header.components(separatedBy: "\r\n")
                let lower = lines.dropFirst().map { $0.lowercased() }
                var length = 0
                if let field = lines.dropFirst().first(where: { $0.lowercased().hasPrefix("content-length:") }),
                   let value = Int(field.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces) ?? "") {
                    length = value
                }
                let body = Data(bytes[end.upperBound...])
                if body.count < length {
                    if done { connection.cancel() } else { self.receive(connection, bytes) }
                    return
                }
                let result = self.response(header: header, lines: lines, lower: lower, body: Data(body.prefix(length)))
                connection.send(content: result, completion: .contentProcessed { _ in connection.cancel() })
            }
        }
    }

    private func response(header: String, lines: [String], lower: [String], body: Data) -> Data {
        let request = lines.first?.components(separatedBy: " ") ?? []
        guard request.count >= 2 else { return reply("400 Bad Request", "text/plain", Data()) }
        let method = request[0]
        let route = String(request[1].components(separatedBy: "?")[0])
        let head = method == "HEAD"
        let prefix = "/n/\(token)/"
        guard route.hasPrefix(prefix) else { return reply("404 Not Found", "text/plain", Data()) }
        let path = String(route.dropFirst(prefix.count))
        func asset(_ relative: String) -> Data? {
            try? Data(contentsOf: root.appendingPathComponent(relative))
        }
        switch path {
        case "", "index.html":
            guard ["GET", "HEAD"].contains(method) else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            guard let data = asset("index.html") else { return reply("404 Not Found", "text/plain", Data()) }
            return reply("200 OK", "text/html; charset=utf-8", data, head: head)
        case "tv.js":
            guard ["GET", "HEAD"].contains(method) else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            guard let data = asset("tv.js") else { return reply("404 Not Found", "text/plain", Data()) }
            return reply("200 OK", "text/javascript; charset=utf-8", data, head: head)
        case "package.zip":
            guard ["GET", "HEAD"].contains(method) else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            guard let url = packageURL, let data = try? Data(contentsOf: url) else {
                return reply("404 Not Found", "text/plain", Data())
            }
            var result = Data("HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: application/zip\r\nContent-Length: \(data.count)\r\n\r\n".utf8)
            if !head { result.append(data) }
            return result
        case "api/config":
            guard method == "GET" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            var config: [String: Any] = ["action": action, "version": version]
            if action == "install" {
                config["packageSha256"] = packageHash
                config["packageSize"] = packageSize
            } else {
                config["packageSha256"] = ""
                config["packageSize"] = 0
            }
            return json(config)
        case "api/state":
            guard method == "GET" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            return json(state)
        case "api/event":
            guard method == "POST" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            do { try applyEvent(body) } catch { return reply("400 Bad Request", "text/plain", Data()) }
            return reply("200 OK", "application/json; charset=utf-8", Data("{\"ok\":true}".utf8))
        default:
            return reply("404 Not Found", "text/plain", Data())
        }
    }
}
