import Foundation
import Network

@MainActor final class VidaaLab {
    private var listener: NWListener?
    private var pending: CheckedContinuation<Int, Error>?
    private var active = 0
    private let root: URL
    private let types = ["remote.js":"text/javascript", "index.html":"text/html; charset=utf-8", "probe.js":"text/javascript",
                         "test264.mp4":"video/mp4", "test265.mp4":"video/mp4", "test.webm":"video/webm"]

    private lazy var preview: [String:String] = {
        guard let data = try? Data(contentsOf: root.appendingPathComponent("smart/files.json")) else { return [:] }
        return (try? JSONDecoder().decode([String:String].self, from:data)) ?? [:]
    }()
    private let report: (String) -> Void
    init(root: URL, report: @escaping (String) -> Void = { _ in }) {
        self.root = root
        self.report = report
    }
    deinit { listener?.cancel() }

    private var keys: [(code: Int, expires: TimeInterval)] = []

    func remote(_ code: Int) -> Bool {
        guard listener != nil, (1...9).contains(code) else { return false }
        let now = ProcessInfo.processInfo.systemUptime
        keys.removeAll { $0.expires < now }
        guard keys.count < 8 else { return false }
        keys.append((code, now + 1.8))
        return true
    }

    func stop() {
        keys.removeAll()
        listener?.cancel()
        listener = nil
        pending?.resume(throwing: CancellationError())
        pending = nil
    }

    func start(ip: String) async throws -> Int {
        stop()
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(ip), port: .any)
        let server = try NWListener(using: parameters)
        listener = server
        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            server.stateUpdateHandler = { [weak self, weak server] state in
                MainActor.assumeIsolated {
                    guard let self, let server, self.listener === server else { return }
                    switch state {
                    case .ready:
                        guard let port = server.port else { self.stop(); return }
                        self.pending?.resume(returning: Int(port.rawValue))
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
                    guard let self, self.active < 6 else { connection.cancel(); return }
                    self.active += 1
                    connection.stateUpdateHandler = { [weak self] state in
                        MainActor.assumeIsolated {
                            if case .cancelled = state { self?.active -= 1 }
                        }
                    }
                    connection.start(queue: .main)
                    self.receive(connection, Data())
                    DispatchQueue.main.asyncAfter(deadline: .now()+6) { connection.cancel() }
                }
            }
            server.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now()+600) { [weak self, weak server] in
                if self?.listener === server { self?.stop() }
            }
        }
    }

    private func receive(_ connection: NWConnection, _ buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, done, error in
            MainActor.assumeIsolated {
                guard let self, let data, error == nil, buffer.count + data.count <= 8192 else { connection.cancel(); return }
                let bytes = buffer + data
                guard let end = bytes.range(of: Data("\r\n\r\n".utf8)) else {
                    if done { connection.cancel() } else { self.receive(connection, bytes) }
                    return
                }
                let header = String(decoding: bytes[..<end.lowerBound], as: UTF8.self)
                connection.send(content: self.response(header), completion: .contentProcessed { _ in connection.cancel() })
            }
        }
    }

    func response(_ header: String) -> Data {
        func reply(_ status: String, _ extra: String = "") -> Data {
            Data(("HTTP/1.1 " + status + "\r\nConnection: close\r\nCache-Control: no-store\r\n" + extra + "\r\n").utf8)
        }
        let lines = header.components(separatedBy: "\r\n")
        let request = lines[0].components(separatedBy: " ")
        guard request.count >= 2, ["GET","HEAD"].contains(request[0]) else { return reply("405 Method Not Allowed") }
        if request[0] == "GET", request[1] == "/remote",
           lines.contains(where: { $0.lowercased() == "x-vidaa-poll: 1" }) {
            let now = ProcessInfo.processInfo.systemUptime
            keys.removeAll { $0.expires < now }
            let code = keys.isEmpty ? 0 : keys.removeFirst().code
            return reply("204 No Content", "X-Vidaa-Key: \(code)\r\n")
        }
        if request[0] == "GET", request[1] == "/event" {
            guard let field = lines.first(where: { $0.lowercased().hasPrefix("x-vidaa-event:") }),
                  let value = field.split(separator: ":", maxSplits: 1).last else { return reply("400 Bad Request") }
            let code = value.trimmingCharacters(in: .whitespaces)
            guard code.utf8.count == 2, code.utf8.allSatisfy({ (48...57).contains($0) }) else { return reply("400 Bad Request") }
            report(code)
            return reply("204 No Content")
        }
        let resource = request[1].components(separatedBy: "?")[0]
        let name = resource == "/" ? "index.html" : String(resource.dropFirst())
        guard request[1].hasPrefix("/"), let type = types[name] ?? preview[name],
              let data = try? Data(contentsOf: root.appendingPathComponent(name)) else { return reply("404 Not Found") }
        var start = 0, end = data.count - 1
        var extra = ""
        if let range = lines.first(where: { $0.lowercased().hasPrefix("range:") }) {
            let value = range.dropFirst(6).trimmingCharacters(in: .whitespaces)
            let parts = value.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
            let invalid = reply("416 Range Not Satisfiable", "Content-Range: bytes */\(data.count)\r\n")
            guard value.hasPrefix("bytes="), parts.count == 2 else { return invalid }
            if parts[0].isEmpty {
                guard let suffix = Int(parts[1]), suffix > 0 else { return invalid }
                start = max(0, data.count - suffix)
            } else {
                guard let offset = Int(parts[0]), offset >= 0 else { return invalid }
                start = offset
                if !parts[1].isEmpty {
                    guard let last = Int(parts[1]) else { return invalid }
                    end = min(end, last)
                }
            }
            guard start <= end else { return invalid }
            extra = "Content-Range: bytes \(start)-\(end)/\(data.count)\r\n"
        }
        let fields = "Content-Type: \(type)\r\nAccept-Ranges: bytes\r\nContent-Length: \(end-start+1)\r\n"
        var result = reply(extra.isEmpty ? "200 OK" : "206 Partial Content", fields + extra)
        if request[0] == "GET" { result.append(data[start...end]) }
        return result
    }
}
