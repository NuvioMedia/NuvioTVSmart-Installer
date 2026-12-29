import Foundation
import Network

/// Finds Samsung Tizen, LG webOS, Amazon Vega OS and VIDAA devices on the phone's network.
///
/// iOS blocks SSDP multicast without Apple's restricted multicast entitlement, which a sideloaded
/// build cannot carry, so this scans the phone's /24 over TCP instead: 8001 is the Samsung REST
/// API, 9922 the LG Developer Mode SSH port, 3001 the LG remote port. Hits are then verified so
/// unrelated hosts never reach the picker.
enum Discovery {
    private static let samsungPort: UInt16 = 8001
    private static let lgDevModePort: UInt16 = 9922
    private static let lgRemotePort: UInt16 = 3001
    private static let vidaaPort: UInt16 = 36669
    private static let batchSize = 48
    private static let probeTimeoutMs = 280
    private static let queue = DispatchQueue(label: "com.nuvio.installer.discovery", attributes: .concurrent)

    static func discover(timeoutMs: Int = 8000) async -> [[String: Any]] {
        // shortcut: only the /24 around the phone is scanned; wider subnets need a manual IP.
        guard let subnet = localSubnet() else { return [] }
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
        var hits: [String: Set<UInt16>] = [:]
        for port in [samsungPort, lgDevModePort, lgRemotePort, 5555, vidaaPort] {
            for ip in await scan(subnet, port: port, deadline: deadline) {
                hits[ip, default: []].insert(port)
            }
            if Date() >= deadline { break }
        }

        var devices: [[String: Any]] = []
        for (ip, ports) in hits {
            if ports.contains(5555), let vda = try? await SamsungTransport.connect({ _, _ in }, ip: ip, vega: true) {
                vda.close()
                devices.append(["brand": "vega", "name": "Fire TV", "model": "Vega OS", "ip": ip, "devMode": true])
            } else if ports.contains(samsungPort), let samsung = await samsungDevice(ip) {
                devices.append(samsung)
            } else if ports.contains(lgDevModePort) || ports.contains(lgRemotePort) {
                devices.append([
                    "brand": "lg",
                    "name": "LG TV",
                    "model": "",
                    "ip": ip,
                    "devMode": ports.contains(lgDevModePort)
                ])
            } else if ports.contains(vidaaPort) {
                devices.append([
                    "brand": "vidaa",
                    "name": "VIDAA TV",
                    "model": "",
                    "ip": ip,
                    "devMode": true
                ])
            }
        }
        return devices.sorted {
            let left = ($0["brand"] as? String) == "samsung" ? 0 : 1
            let right = ($1["brand"] as? String) == "samsung" ? 0 : 1
            if left != right { return left < right }
            return ipValue($0["ip"] as? String ?? "") < ipValue($1["ip"] as? String ?? "")
        }
    }

    /// Fire TV devices ready for an install.
    static func findVega() async -> [[String: Any]] {
        guard let subnet = localSubnet() else { return [] }
        var devices: [[String: Any]] = []
        let own = localIPv4Addresses()
        for ip in await scan(subnet, port: 5555, deadline: Date().addingTimeInterval(8)) where !own.contains(ip) {
            if await vegaStatus(ip) == "ready" { devices.append(["ip": ip]) }
        }
        return devices
    }

    private static func localSubnet() -> String? {
        var result: String?
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let flags = Int32(ptr.pointee.ifa_flags)
            guard let addr = ptr.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET),
                  flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0 else { continue }
            let name = String(cString: ptr.pointee.ifa_name)
            if name.hasPrefix("utun") || name.hasPrefix("awdl") || name.hasPrefix("llw") { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count),
                              nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let parts = String(cString: host).split(separator: ".")
            guard parts.count == 4 else { continue }
            let prefix = parts.prefix(3).joined(separator: ".")
            if name == "en0" { return prefix }
            if result == nil { result = prefix }
        }
        return result
    }

    private static func scan(_ subnet: String, port: UInt16, deadline: Date) async -> [String] {
        var open: [String] = []
        for start in stride(from: 1, through: 254, by: batchSize) {
            if Date() >= deadline { break }
            let ips = (start..<min(start + batchSize, 255)).map { "\(subnet).\($0)" }
            let results = await withTaskGroup(of: (String, Bool).self) { group in
                for ip in ips {
                    group.addTask { (ip, await tcpOpen(ip, port: port)) }
                }
                var found: [(String, Bool)] = []
                for await result in group { found.append(result) }
                return found
            }
            open.append(contentsOf: results.filter { $0.1 }.map { $0.0 })
        }
        return open
    }

    private static func tcpOpen(_ host: String, port: UInt16) async -> Bool {
        guard let endpointPort = NWEndpoint.Port(rawValue: port) else { return false }
        return await withCheckedContinuation { continuation in
            let connection = NWConnection(host: NWEndpoint.Host(host), port: endpointPort, using: .tcp)
            let state = ResumeOnce(continuation)
            connection.stateUpdateHandler = { newState in
                switch newState {
                case .ready: state.finish(true); connection.cancel()
                case .failed, .cancelled, .waiting: state.finish(false); connection.cancel()
                default: break
                }
            }
            connection.start(queue: queue)
            queue.asyncAfter(deadline: .now() + .milliseconds(probeTimeoutMs)) {
                state.finish(false)
                connection.cancel()
            }
        }
    }

    private static func samsungDevice(_ ip: String) async -> [String: Any]? {
        guard let url = URL(string: "http://\(ip):8001/api/v2/") else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 1.5
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let device = root["device"] as? [String: Any] else { return nil }
        let name = (device["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let model = (device["modelName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty && model.isEmpty { return nil }
        return [
            "brand": "samsung",
            "name": name.isEmpty ? "Samsung TV" : name,
            "model": model,
            "ip": ip,
            "developerIp": device["developerIP"] as? String ?? ""
        ]
    }

    private static func ipValue(_ ip: String) -> Int {
        ip.split(separator: ".").reduce(0) { $0 * 256 + (Int($1) ?? 0) }
    }

    private final class ResumeOnce {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Bool, Never>?

        init(_ continuation: CheckedContinuation<Bool, Never>) {
            self.continuation = continuation
        }

        func finish(_ value: Bool) {
            lock.lock()
            let pending = continuation
            continuation = nil
            lock.unlock()
            pending?.resume(returning: value)
        }
    }
}
