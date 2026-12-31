import Foundation
import Darwin

/// Guided VIDAA install/removal: temporary LAN server for the TV Browser page and TV module.
final class VidaaInstall {
    private let root: URL
    private let emit: Emit
    private let lock = NSRecursiveLock()
    private var listener: Int32 = -1
    private var socketQueue = DispatchQueue(label: "com.nuvio.installer.vidaa", attributes: .concurrent)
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

    deinit { stop() }

    func stop() {
        lock.lock()
        let fd = listener
        listener = -1
        lock.unlock()
        if fd >= 0 { Darwin.close(fd) }
    }

    func stateSnapshot() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        return state
    }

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
        let safeAction = ["uninstall", "logs"].contains(requestedAction) ? requestedAction : "install"
        var verifiedVersion = ""
        var hash = ""
        var size = 0
        if safeAction == "install" {
            guard let package else { throw InstallerError("A VIDAA package is required") }
            (verifiedVersion, hash) = try verifyPackage(package)
            size = packageSize
        }
        lock.lock()
        defer { lock.unlock() }
        action = safeAction
        version = verifiedVersion
        packageURL = safeAction == "install" ? package : nil
        packageHash = hash
        packageSize = size
        let uuid = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        token = String(uuid.prefix(6))
        lastLog = ""
        state = [
            "action": safeAction,
            "version": verifiedVersion,
            "phase": "waiting",
            "stage": "waiting",
            "message": safeAction == "logs" ? "Ready to receive the Nuvio log" : safeAction == "uninstall" ? "Ready to remove Nuvio TV" : "Ready to install Nuvio TV",
            "percent": 0,
            "done": false,
            "error": "",
            "needsRestart": false
        ]
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw InstallerError("Could not open VIDAA server") }
        var yes: Int32 = 1
        Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = in_port_t(0).bigEndian
        guard inet_pton(AF_INET, ip, &address.sin_addr) == 1 else {
            Darwin.close(fd)
            throw InstallerError("Choose one of this device's local network addresses.")
        }
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0, Darwin.listen(fd, 8) == 0 else {
            Darwin.close(fd)
            throw InstallerError("Could not listen on the local network")
        }
        var actual = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let named = withUnsafeMutablePointer(to: &actual) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.getsockname(fd, $0, &length)
            }
        }
        guard named == 0 else {
            Darwin.close(fd)
            throw InstallerError("Could not read the local server port")
        }
        let port = Int(UInt16(bigEndian: actual.sin_port))
        listener = fd
        let url = "http://\(ip):\(port)/n/\(token)/"
        state["url"] = url
        socketQueue.async { [weak self] in self?.acceptLoop(fd) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 600) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            let current = self.listener
            self.lock.unlock()
            if current == fd { self.stop() }
        }
        return ["ok": true, "url": url, "port": port, "action": safeAction, "version": verifiedVersion]
    }

    private func acceptLoop(_ fd: Int32) {
        while true {
            let client = Darwin.accept(fd, nil, nil)
            if client < 0 {
                if errno == EINTR { continue }
                break
            }
            socketQueue.async { [weak self] in self?.serve(client) }
        }
    }

    private func receiveRequest(_ fd: Int32) -> (header: String, body: Data)? {
        var buffer = Data()
        var expected = -1
        var headerEnd: Range<Data.Index>?
        while true {
            var chunk = [UInt8](repeating: 0, count: 65536)
            let count = chunk.withUnsafeMutableBytes { buffer in
                Darwin.recv(fd, buffer.baseAddress, buffer.count, 0)
            }
            if count <= 0 { return nil }
            buffer.append(contentsOf: chunk.prefix(Int(count)))
            if buffer.count > 2 * 1024 * 1024 { return nil }
            if headerEnd == nil {
                headerEnd = buffer.range(of: Data("\r\n\r\n".utf8))
                if let end = headerEnd {
                    let header = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
                    let lines = header.components(separatedBy: "\r\n")
                    if let field = lines.dropFirst().first(where: { $0.lowercased().hasPrefix("content-length:") }),
                       let value = Int(field.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces) ?? "") {
                        expected = value
                    } else {
                        expected = 0
                    }
                }
            }
            if let end = headerEnd, expected >= 0, buffer.count - end.upperBound >= expected {
                let header = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
                let body = Data(buffer[end.upperBound..<min(buffer.count, end.upperBound + expected)])
                return (header, body)
            }
        }
    }

    private func sendAll(_ fd: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            var offset = 0
            while offset < data.count {
                let written = Darwin.send(fd, base + offset, data.count - offset, 0)
                if written <= 0 {
                    if written < 0 && errno == EINTR { continue }
                    break
                }
                offset += written
            }
        }
    }

    private func serve(_ fd: Int32) {
        defer { Darwin.close(fd) }
        var timeout = timeval(tv_sec: 10, tv_usec: 0)
        Darwin.setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        guard let request = receiveRequest(fd) else { return }
        let response = handle(header: request.header, body: request.body)
        sendAll(fd, response)
    }

    private func log(_ text: String, _ type: String = "info") {
        lock.lock()
        defer { lock.unlock() }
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
        if stage == "diagnose" {
            let data = try JSONSerialization.data(withJSONObject: event["report"] as? [String: Any] ?? [:], options: [.sortedKeys, .withoutEscapingSlashes])
            log("VIDAA diagnostics: " + String(String(decoding: data, as: UTF8.self).prefix(8000)))
            return
        }
        let allowed = Set(["staging", "downloading", "verifying", "installing", "removing", "sending", "done", "error"])
        guard allowed.contains(stage) else { throw InstallerError("Invalid event") }
        lock.lock()
        defer { lock.unlock() }
        if stage == "error" || event["error"] != nil {
            let message = ((event["error"] as? String)?.isEmpty == false ? event["error"] as? String : event["message"] as? String) ?? "Operation failed"
            state["phase"] = "error"
            state["stage"] = "error"
            state["error"] = String(message.prefix(500))
            state["message"] = String(message.prefix(500))
            state["done"] = false
            log("VIDAA: \(message)", "error")
        } else if stage == "done" || (event["done"] as? Bool ?? false) {
            let message = (event["message"] as? String) ?? "Done"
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
            state["error"] = ""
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

    private func handle(header: String, body: Data) -> Data {
        let lines = header.components(separatedBy: "\r\n")
        let request = lines.first?.components(separatedBy: " ") ?? []
        guard request.count >= 2 else { return reply("400 Bad Request", "text/plain", Data()) }
        let method = request[0]
        let route = String(request[1].components(separatedBy: "?")[0])
        let head = method == "HEAD"
        lock.lock()
        let currentToken = token
        let currentAction = action
        let currentVersion = version
        let currentPackage = packageURL
        let currentHash = packageHash
        let currentSize = packageSize
        let currentState = state
        lock.unlock()
        let prefix = "/n/\(currentToken)/"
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
            guard let url = currentPackage, let data = try? Data(contentsOf: url) else {
                return reply("404 Not Found", "text/plain", Data())
            }
            var result = Data("HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: application/zip\r\nContent-Length: \(data.count)\r\n\r\n".utf8)
            if !head { result.append(data) }
            return result
        case "api/config":
            guard method == "GET" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            var config: [String: Any] = ["action": currentAction, "version": currentVersion]
            if currentAction == "install" {
                config["packageSha256"] = currentHash
                config["packageSize"] = currentSize
            } else {
                config["packageSha256"] = ""
                config["packageSize"] = 0
            }
            return json(config)
        case "api/state":
            guard method == "GET" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            return json(currentState)
        case "api/event":
            guard method == "POST" else { return reply("405 Method Not Allowed", "text/plain", Data()) }
            do { try applyEvent(body) } catch { return reply("400 Bad Request", "text/plain", Data()) }
            return reply("200 OK", "application/json; charset=utf-8", Data("{\"ok\":true}".utf8))
        default:
            return reply("404 Not Found", "text/plain", Data())
        }
    }
}
