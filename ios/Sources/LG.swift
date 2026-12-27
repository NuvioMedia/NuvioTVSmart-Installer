import Foundation
import Citadel
import NIOCore
import Crypto

/// runLg / device profile handling from main.js. The webOS CLI (ares-*) is replaced by the same
/// operations done natively: novacom-devices.json profiles, the :9991 key download and SSH + luna-send.
enum LG {
    // MARK: Device store (~/.webos/tv/novacom-devices.json and ~/.ssh)

    static var dataDir: URL { Paths.home.appendingPathComponent(".webos/tv", isDirectory: true) }
    static var sshDir: URL { Paths.home.appendingPathComponent(".ssh", isDirectory: true) }
    static var devicesPath: URL { dataDir.appendingPathComponent("novacom-devices.json") }

    static func readDevices() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: devicesPath),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return list
    }

    static func writeDevices(_ devices: [[String: Any]]) throws {
        try Paths.ensureDir(dataDir)
        let data = try JSONSerialization.data(withJSONObject: devices, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: devicesPath, options: .atomic)
    }

    static func str(_ v: Any?) -> String { (v as? String) ?? (v.map { "\($0)" } ?? "") }
    static func keyName(_ entry: [String: Any]) -> String { str((entry["privateKey"] as? [String: Any])?["openSsh"]).trimmed }
    static func isDefault(_ entry: [String: Any]) -> Bool { (entry["default"] as? Bool) == true || str(entry["default"]).lowercased() == "true" }
    static func keyReadable(_ name: String) -> Bool { !name.isEmpty && FileManager.default.isReadableFile(atPath: sshDir.appendingPathComponent(name).path) }

    static func listRegistered() -> [[String: Any]] {
        var unique: [String: [String: Any]] = [:]
        for entry in readDevices() {
            let name = str(entry["name"]).trimmed
            guard !name.isEmpty else { continue }
            let device: [String: Any] = [
                "name": name, "host": str(entry["host"]).trimmed, "default": isDefault(entry),
                "keyReady": keyReadable(keyName(entry)), "removable": (entry["indelible"] as? Bool) != true
            ]
            let score = { (d: [String: Any]) in ((d["keyReady"] as? Bool) == true ? 2 : 0) + ((d["default"] as? Bool) == true ? 1 : 0) }
            let key = name.lowercased()
            if score(device) > (unique[key].map(score) ?? -1) { unique[key] = device }
        }
        return unique.values.sorted {
            let l = ($0["default"] as? Bool) == true ? 1 : 0, r = ($1["default"] as? Bool) == true ? 1 : 0
            if l != r { return l > r }
            return str($0["name"]).localizedCompare(str($1["name"])) == .orderedAscending
        }
    }

    static func defaultDeviceName(_ ip: String) -> String {
        let slug = ip.trimmed.replacingRegex("[^a-z0-9]+", with: "-").replacingRegex("^-+|-+$", with: "")
        return "nuvio-lg-\(slug.isEmpty ? "tv" : slug)"
    }

    static func infoArgs(_ host: String) -> [String] {
        ["--info", "username=prisoner", "--info", "host=\(host)", "--info", "port=9922", "--info", "default=true"]
    }

    static func command(_ emit: Emit, _ cmd: String, _ args: [String]) {
        let shown = args.enumerated().map { i, a in i > 0 && args[i - 1] == "--passphrase" ? "********" : a }
        emit("command", "$ \(cmd) \(shown.joined(separator: " "))")
    }

    /// ares-setup-device --add/--modify (makes the profile the default one, like default=true).
    static func setupDevice(_ name: String, host: String) throws {
        var devices = readDevices().map { d -> [String: Any] in var d = d; d["default"] = false; return d }
        if let i = devices.firstIndex(where: { str($0["name"]) == name }) {
            devices[i]["host"] = host; devices[i]["port"] = 9922; devices[i]["username"] = "prisoner"; devices[i]["default"] = true
        } else {
            devices.append(["name": name, "host": host, "port": 9922, "username": "prisoner", "profile": "tv",
                            "type": "starfish", "description": "new device", "default": true, "files": "stream"])
        }
        try writeDevices(devices)
    }

    static func removeDevice(_ name: String) throws {
        let devices = readDevices()
        for d in devices where str(d["name"]) == name {
            let k = keyName(d)
            if !k.isEmpty { try? FileManager.default.removeItem(at: sshDir.appendingPathComponent(k)) }
        }
        try writeDevices(devices.filter { str($0["name"]) != name })
    }

    // MARK: Profile resolution (same as main.js)

    struct ResolvedDevice { let name: String; let host: String; let keyPath: URL; let passphrase: String }

    static func findExistingWithKey(_ deviceName: String, _ host: String, allowDifferentHostForName: Bool) -> ResolvedDevice? {
        let withKeys = readDevices().filter { !keyName($0).isEmpty }
        let hostMatches = host.isEmpty ? withKeys : withKeys.filter { str($0["host"]) == host }
        var device = deviceName.isEmpty ? nil : hostMatches.first { str($0["name"]) == deviceName }
        if device == nil && allowDifferentHostForName && !deviceName.isEmpty { device = withKeys.first { str($0["name"]) == deviceName } }
        if device == nil && deviceName.isEmpty && host.isEmpty { device = hostMatches.first(where: isDefault) }
        if device == nil { device = hostMatches.first }
        guard let d = device else { return nil }
        let keyPath = sshDir.appendingPathComponent(keyName(d))
        guard FileManager.default.isReadableFile(atPath: keyPath.path) else { return nil }
        return ResolvedDevice(name: str(d["name"]), host: str(d["host"]), keyPath: keyPath, passphrase: str(d["passphrase"]))
    }

    static func resolveExisting(_ emit: Emit, _ requestedName: String, _ ip: String) throws -> String {
        let deviceName = requestedName.trimmed, host = ip.trimmed
        guard let existing = findExistingWithKey(deviceName, host, allowDifferentHostForName: !deviceName.isEmpty && !host.isEmpty) else {
            throw InstallerError("No usable SSH key was found for this LG device. Enter the TV IP and current Developer Mode passphrase, then press Install to create or overwrite the saved profile.")
        }
        if deviceName.isEmpty && host.isEmpty {
            let label = existing.host.isEmpty ? existing.name : "\(existing.name) (\(existing.host))"
            emit("info", "Using saved LG webOS device profile: \(label).")
        }
        if !deviceName.isEmpty && !host.isEmpty && existing.name == deviceName && existing.host != host {
            emit("info", "Updating LG device profile \"\(deviceName)\" from \(existing.host.isEmpty ? "unknown host" : existing.host) to \(host).")
            command(emit, "ares-setup-device", ["--modify", deviceName] + infoArgs(host))
            try setupDevice(deviceName, host: host)
            emit("success", "LG device IP updated.")
        }
        return existing.name
    }

    static func configure(_ emit: Emit, ip: String, requestedName: String, passphrase: String) async throws -> String {
        let host = try requireValue(ip, "IP LG TV")
        let deviceName = requestedName.trimmed.isEmpty ? defaultDeviceName(host) : requestedName.trimmed
        emit("info", "Automatically configuring LG webOS device: \(deviceName)")
        let matching = readDevices().filter { str($0["name"]) == deviceName }
        let canReplace = !matching.isEmpty && matching.allSatisfy { ($0["indelible"] as? Bool) != true }
        if canReplace {
            emit("info", "Replacing existing LG device profile \"\(deviceName)\" and its saved authentication.")
            command(emit, "ares-setup-device", ["--remove", deviceName]); try removeDevice(deviceName)
            command(emit, "ares-setup-device", ["--add", deviceName] + infoArgs(host)); try setupDevice(deviceName, host: host)
        } else if !matching.isEmpty {
            emit("info", "Updating protected LG device profile \"\(deviceName)\".")
            command(emit, "ares-setup-device", ["--modify", deviceName] + infoArgs(host)); try setupDevice(deviceName, host: host)
        } else {
            command(emit, "ares-setup-device", ["--add", deviceName] + infoArgs(host)); try setupDevice(deviceName, host: host)
        }

        emit("info", "Downloading and overwriting the SSH key for \"\(deviceName)\".")
        command(emit, "ares-novacom", ["--device", deviceName, "--getkey", "--passphrase", passphrase])
        let pem = try await WebOSKey.download(host: host)
        _ = try WebOSKey.openSSH(fromPEM: pem, passphrase: passphrase) // validates the passphrase like ares does on first use
        try Paths.ensureDir(sshDir)
        let keyFile = "\(deviceName)_webos"
        let keyPath = sshDir.appendingPathComponent(keyFile)
        try pem.write(to: keyPath, atomically: true, encoding: .utf8)
        var devices = readDevices()
        for i in devices.indices where str(devices[i]["name"]) == deviceName {
            devices[i]["privateKey"] = ["openSsh": keyFile]
            devices[i]["passphrase"] = passphrase
        }
        try writeDevices(devices)
        emit("stdout", "SSH Private Key: \(keyPath.path)")
        emit("success", "LG profile and SSH key saved.")
        return deviceName
    }

    static func delete(_ emit: Emit, _ requestedName: String) throws {
        let deviceName = try requireValue(requestedName, "LG device name")
        let matching = readDevices().filter { str($0["name"]) == deviceName }
        if matching.isEmpty { throw InstallerError("LG device profile \"\(deviceName)\" was not found.") }
        if matching.contains(where: { ($0["indelible"] as? Bool) == true }) {
            throw InstallerError("LG device profile \"\(deviceName)\" is protected by the webOS CLI and cannot be deleted.")
        }
        command(emit, "ares-setup-device", ["--remove", deviceName])
        try removeDevice(deviceName)
        emit("success", "LG device profile \"\(deviceName)\" deleted.")
    }

    // MARK: runLg

    static func run(_ config: InstallerConfig, _ emit: Emit, action: String, options: [String: Any]) async throws {
        let ip = str(options["ip"]).trimmed
        let passphrase = str(options["lgPassphrase"]).trimmed
        let deviceName = str(options["deviceName"])
        let device = passphrase.isEmpty
            ? try resolveExisting(emit, deviceName, ip)
            : try await configure(emit, ip: ip, requestedName: deviceName, passphrase: passphrase)
        guard let profile = findExistingWithKey(device, "", allowDifferentHostForName: true) else {
            throw InstallerError("No usable SSH key was found for this LG device. Enter the TV IP and current Developer Mode passphrase, then press Install to create or overwrite the saved profile.")
        }
        let appId = config.webos.appId

        if action == "install" || action == "update" {
            await renewDevModeSession(profile, device, emit)
        }

        if action == "launch" {
            command(emit, "ares-launch", ["--device", device, appId])
            try await withSession(profile, tool: "ares-launch", emit) { client in
                let out = try await luna(client, "luna://com.webos.applicationManager/launch", #"{"id":"\#(appId)"}"#, single: true)
                guard out.contains("\"returnValue\":true") || out.contains("\"returnValue\": true") else {
                    throw toolFailure(emit, "ares-launch", "[com.webos.applicationManager failure]: luna-send command failed \(lunaReason(out))")
                }
                emit("stdout", "[Info] Set target device : \(device)\nLaunched application \(appId)")
            }
            return
        }

        if action == "uninstall" {
            command(emit, "ares-install", ["--device", device, "--remove", appId])
            try await withSession(profile, tool: "ares-install", emit) { client in
                let state = try await lunaSubscribe(client, "luna://com.webos.appInstallService/dev/remove",
                                                    #"{"id":"\#(appId)","subscribe":true}"#, success: "removed|^SUCCESS")
                if let failure = state { throw toolFailure(emit, "ares-install", "[com.webos.appInstallService failure]: luna-send command failed \(failure)") }
                emit("stdout", "Removing package \(appId)\nSuccess")
            }
            return
        }

        if action == "update" {
            let installed = try await withSession(profile, tool: "ares-install", emit) { client -> String in
                let out = try await luna(client, "luna://com.webos.applicationManager/dev/listApps", "{}", single: true)
                return listedVersion(out, appId)
            }
            if try await Releases.isAlreadyUpToDate(config, emit, installed: installed, releaseId: str(options["releaseId"])) { return }
        }

        let packagePathOption = str(options["packagePath"])
        let packagePath = packagePathOption.isEmpty
            ? try await Releases.resolveAsset(config, emit, platform: "webos", releaseId: str(options["releaseId"]),
                                              fullHd: try await isFullHdTv(profile, str(options["lgResolution"])))
            : URL(fileURLWithPath: packagePathOption)
        command(emit, "ares-install", ["--device", device, packagePath.path])
        do {
            try await withSession(profile, tool: "ares-install", emit) { client in
                try await install(client, emit, packagePath)
            }
        } catch let error as InstallerError {
            if passphrase.isEmpty && "\(error.message)\n\(error.stderr)".matches("authentication methods failed|ssh exec failure") {
                throw InstallerError("LG authentication failed for device \"\(device)\". Enter the current Developer Mode passphrase and press Install again to overwrite the saved profile and SSH key.")
            }
            throw error
        }
    }

    // MARK: Developer Mode session (1000 hours, renewed against LG's endpoint)

    private static let devModeTokenFile = "/var/luna/preferences/devmode_enabled"
    private static let devModeEndpoint = "https://developer.lge.com/secure"
    private static var tokenCachePath: URL { dataDir.appendingPathComponent("webos-dev-mode-tokens.json") }

    private static func readTokenCache() -> [String: String] {
        guard let data = try? Data(contentsOf: tokenCachePath),
              let map = try? JSONSerialization.jsonObject(with: data) as? [String: String] else { return [:] }
        return map
    }

    private static func writeTokenCache(_ cache: [String: String]) {
        try? Paths.ensureDir(dataDir)
        if let data = try? JSONSerialization.data(withJSONObject: cache, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: tokenCachePath, options: .atomic)
        }
    }

    private static func validToken(_ value: String) -> Bool {
        value.range(of: "^[0-9A-Za-z]{16,}$", options: .regularExpression) != nil
    }

    private static func readToken(_ client: SSHClient) async throws -> String {
        let token = String(buffer: try await client.executeCommand("cat \(devModeTokenFile)")).trimmed
        guard validToken(token) else { throw InstallerError("The TV did not return a Developer Mode session token.") }
        return token
    }

    private static func devModeRequest(_ endpoint: String, _ token: String) async throws -> [String: Any] {
        guard var components = URLComponents(string: "\(devModeEndpoint)/\(endpoint)") else {
            throw InstallerError("Invalid Developer Mode endpoint.")
        }
        components.queryItems = [URLQueryItem(name: "sessionToken", value: token)]
        var request = URLRequest(url: components.url!)
        request.timeoutInterval = 15
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw InstallerError("The LG Developer Mode service is unavailable.")
        }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw InstallerError("The LG Developer Mode service returned an invalid response.")
        }
        guard str(object["result"]) == "success" else {
            let message = str(object["errorMsg"])
            throw InstallerError(message.isEmpty ? "LG rejected the Developer Mode session token." : message)
        }
        return object
    }

    private static func resolveToken(_ profile: ResolvedDevice, _ deviceName: String) async throws -> (token: String, source: String) {
        let cache = readTokenCache()
        let fresh = try? await withSession(profile, tool: "ares-novacom", { _, _ in }, quiet: true, connectTimeout: .seconds(5)) { client in
            try await readToken(client)
        }
        if let fresh {
            if cache[deviceName] != fresh {
                var updated = cache
                updated[deviceName] = fresh
                writeTokenCache(updated)
            }
            return (fresh, "tv")
        }
        if let cached = cache[deviceName] { return (cached, "cache") }
        throw InstallerError("The TV is unreachable and no session token is saved yet. Turn the TV on once and try again.")
    }

    static func devModeStatus(_ deviceName: String, renew: Bool) async -> [String: Any] {
        guard let profile = findExistingWithKey(deviceName, "", allowDifferentHostForName: true) else {
            return ["ok": false, "error": "No usable SSH key was found for this LG device."]
        }
        let resolved: (token: String, source: String)
        do {
            resolved = try await resolveToken(profile, deviceName)
        } catch {
            return ["ok": false, "error": errorMessage(error)]
        }
        var renewed = false
        do {
            if renew {
                _ = try await devModeRequest("ResetDevModeSession.dev", resolved.token)
                renewed = true
            }
            let check = try await devModeRequest("CheckDevModeSession.dev", resolved.token)
            return ["ok": true, "remaining": str(check["errorMsg"]), "source": resolved.source]
        } catch {
            if renewed { return ["ok": true, "remaining": "", "source": resolved.source] }
            if resolved.source == "cache" {
                var cache = readTokenCache()
                cache.removeValue(forKey: deviceName)
                writeTokenCache(cache)
            }
            return ["ok": false, "error": errorMessage(error)]
        }
    }

    private static func renewDevModeSession(_ profile: ResolvedDevice, _ deviceName: String, _ emit: Emit) async {
        let result = await devModeStatus(deviceName, renew: true)
        if result["ok"] as? Bool == true {
            emit("info", "Developer Mode session refreshed.")
        } else {
            emit("info", "Developer Mode session was not refreshed: \(str(result["error"]))")
        }
    }

    // MARK: Web Inspector logs (the TV exposes the running app's DevTools protocol on port 9998)

    private static let inspectorPort = 9998

    private static func inspectorTargets(_ host: String) async -> [[String: Any]] {
        for route in ["/json/list", "/pagelist.json"] {
            guard let url = URL(string: "http://\(host):\(inspectorPort)\(route)") else { continue }
            var request = URLRequest(url: url)
            request.timeoutInterval = 3
            guard let (data, response) = try? await URLSession.shared.data(for: request),
                  let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let object = try? JSONSerialization.jsonObject(with: data) else { continue }
            let targets = (object as? [[String: Any]])
                ?? ((object as? [String: Any])?["pages"] as? [[String: Any]])
                ?? []
            if !targets.isEmpty { return targets }
        }
        return []
    }

    private static func inspectorTarget(_ targets: [[String: Any]], _ appId: String) -> [String: Any]? {
        targets.first { target in
            ["url", "title", "description", "id"].contains { key in str(target[key]).contains(appId) }
        }
    }

    private static func inspectorWsUrl(_ target: [String: Any], _ host: String) -> String {
        var wsUrl = str(target["webSocketDebuggerUrl"])
        if wsUrl.isEmpty {
            let frontend = str(target["devtoolsFrontendUrl"])
            if let match = frontend.range(of: "[?&]ws=([^&]+)", options: .regularExpression) {
                let raw = String(frontend[match])
                    .replacingOccurrences(of: "?ws=", with: "")
                    .replacingOccurrences(of: "&ws=", with: "")
                let decoded = raw.removingPercentEncoding ?? raw
                if decoded.hasPrefix("/") {
                    wsUrl = "ws://\(host):\(inspectorPort)\(decoded)"
                } else if decoded.hasPrefix("ws://") || decoded.hasPrefix("wss://") {
                    wsUrl = decoded
                } else if !decoded.isEmpty {
                    wsUrl = "ws://\(decoded)"
                }
            }
        }
        guard var components = URLComponents(string: wsUrl) else { return "" }
        components.host = host
        components.port = inspectorPort
        return components.string ?? ""
    }

    static func startLogs(_ config: InstallerConfig, _ ip: String, _ requestedDeviceName: String) async -> [String: Any] {
        do {
            let host = try requireValue(ip, "IP LG TV")
            let appId = config.webos.appId
            var target = inspectorTarget(await inspectorTargets(host), appId)

            if target == nil,
               let profile = findExistingWithKey(requestedDeviceName, host, allowDifferentHostForName: !requestedDeviceName.isEmpty) {
                try await withSession(profile, tool: "ares-launch", { _, _ in }) { client in
                    _ = try await luna(client, "luna://com.webos.applicationManager/launch", #"{"id":"\#(appId)"}"#, single: true)
                }
                var attempt = 0
                while target == nil && attempt < 10 {
                    attempt += 1
                    try? await Task.sleep(nanoseconds: 1_000_000_000)
                    target = inspectorTarget(await inspectorTargets(host), appId)
                }
            }

            guard let target else {
                return ["ok": false, "error": "Unable to find Nuvio's console on \(host):\(inspectorPort). Make sure the app is running and Developer Mode is active."]
            }
            let wsUrl = inspectorWsUrl(target, host)
            guard !wsUrl.isEmpty else {
                return ["ok": false, "error": "The TV did not return a usable web inspector address."]
            }
            return ["ok": true, "wsUrl": wsUrl]
        } catch {
            return ["ok": false, "error": errorMessage(error)]
        }
    }

    // MARK: SSH + luna-send (what ares-install / ares-launch do on the TV)

    static func toolFailure(_ emit: Emit, _ tool: String, _ detail: String) -> InstallerError {
        let stderr = "\(tool) ERR! \(detail)"
        emit("stderr", stderr)
        return InstallerError("\(tool) exited with code 1", code: "1", stderr: stderr)
    }

    static func withSession<T>(_ profile: ResolvedDevice, tool: String, _ emit: Emit,
                               quiet: Bool = false, connectTimeout: TimeAmount = .seconds(20),
                               _ body: (SSHClient) async throws -> T) async throws -> T {
        let client: SSHClient
        do {
            let pem = try String(contentsOf: profile.keyPath, encoding: .utf8)
            let key = try Insecure.RSA.PrivateKey(sshRsa: WebOSKey.openSSH(fromPEM: pem, passphrase: profile.passphrase))
            client = try await SSHClient.connect(
                host: profile.host, port: 9922,
                authenticationMethod: .rsa(username: "prisoner", privateKey: key),
                hostKeyValidator: .acceptAnything(), // same as ares: TV host keys are not pinned
                reconnect: .never,
                // webOS dropbear builds use RSA host keys and, on older TVs, DH group14 and AES-CTR.
                algorithms: .all,
                connectTimeout: connectTimeout)
        } catch {
            let text = errorMessage(error)
            let auth = text.matches("auth|passphrase|permission") || String(describing: error).matches("auth")
            let detail = auth
                ? "[ssh exec failure]: All configured authentication methods failed (\(text))"
                : "[Tips]: Unable to connect to the target device \(profile.host):9922 (\(text))"
            if quiet { throw InstallerError(detail) }
            throw toolFailure(emit, tool, detail)
        }
        do {
            let result = try await body(client)
            try? await client.close()
            return result
        } catch {
            try? await client.close()
            throw error
        }
    }

    static func sh(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

    static func luna(_ client: SSHClient, _ uri: String, _ param: String, single: Bool) async throws -> String {
        let buffer = try await client.executeCommand("/usr/bin/luna-send-pub \(single ? "-n 1 " : "")-f \(uri) \(sh(param))")
        return String(buffer: buffer)
    }

    /// Full HD and HD TVs draw apps on a 1280x720 plane and show a 1920x1080 package only in the
    /// top-left corner, so they need the release's Full HD package.
    private static func isFullHdTv(_ profile: ResolvedDevice, _ resolution: String) async throws -> Bool {
        if resolution == "720" || resolution == "1080" { return resolution == "720" }
        let info = try? await withSession(profile, tool: "ares-novacom", { _, _ in }, quiet: true, connectTimeout: .seconds(5)) { client in
            try await luna(client, "luna://com.webos.service.tv.systemproperty/getSystemInfo", #"{"keys":["UHD"]}"#, single: true)
        }
        if (info ?? "").matches(#""UHD"\s*:\s*"?false"?\s*[,}]"#) { return true }
        if (info ?? "").matches(#""UHD"\s*:\s*"?true"?\s*[,}]"#) { return false }
        throw InstallerError("Cannot detect LG resolution. Select 720 (HD / Full HD) or 1080 (UHD).")
    }

    static func lunaReason(_ output: String) -> String {
        output.firstGroup(#""errorText"\s*:\s*"([^"]*)""#) ?? output.firstGroup(#""reason"\s*:\s*"([^"]*)""#) ?? output.trimmed
    }

    /// Subscribes like ares (luna-send -i) and returns nil on success or the failure reason.
    static func lunaSubscribe(_ client: SSHClient, _ uri: String, _ param: String, success: String) async throws -> String? {
        let stream = try await client.executeCommandStream("/usr/bin/luna-send-pub -i \(uri) \(sh(param))")
        var text = ""
        for try await chunk in stream {
            guard case .stdout(let b) = chunk else { continue }
            text += String(buffer: b)
            for state in states(text) {
                if state.matches("FAILED") { return lunaReason(text).isEmpty ? state : lunaReason(text) }
                if state.matches(success) { return nil }
            }
            if text.contains("\"returnValue\":false") || text.contains("\"returnValue\": false") { return lunaReason(text) }
        }
        return "luna-send closed before completion"
    }

    static func states(_ text: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: #""state"\s*:\s*"([^"]*)""#) else { return [] }
        return re.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { m in
            Range(m.range(at: 1), in: text).map { String(text[$0]) }
        }
    }

    static func listedVersion(_ output: String, _ appId: String) -> String {
        guard let data = output.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let apps = json["apps"] as? [[String: Any]] else { return "" }
        return str(apps.first { str($0["id"]) == appId }?["version"])
    }

    static func install(_ client: SSHClient, _ emit: Emit, _ packagePath: URL) async throws {
        let tempDir = "/media/developer/temp"
        let ipk = try Data(contentsOf: packagePath)
        let remote = "\(tempDir)/\(packagePath.lastPathComponent)"
        _ = try await client.executeCommand("/usr/bin/test -d \(tempDir) || /bin/mkdir -p \(tempDir)")
        emit("stdout", "Installing package \(packagePath.path)")

        let sftp = try await client.openSFTP()
        try await sftp.withFile(filePath: remote, flags: [.write, .create, .truncate]) { file in
            var offset = 0
            while offset < ipk.count {
                let end = min(offset + 32 * 1024, ipk.count)
                try await file.write(ByteBuffer(bytes: ipk[offset..<end]), at: UInt64(offset))
                offset = end
            }
        }
        // The file is already written and closed; some SFTP servers never acknowledge the channel close.
        Task { try? await sftp.close() }

        // Same transfer check as ares-install: md5 of the last 200 bytes.
        let tail = ipk.suffix(200)
        let srcMd5 = Insecure.MD5.hash(data: tail).map { String(format: "%02x", $0) }.joined()
        let dst = String(buffer: try await client.executeCommand("/usr/bin/tail -c 200 \(sh(remote)) | /usr/bin/md5sum"))
        let dstMd5 = dst.trimmed.components(separatedBy: CharacterSet(charactersIn: " -")).first ?? ""
        if !dstMd5.isEmpty && dstMd5 != srcMd5 {
            throw toolFailure(emit, "ares-install", "[Tips]: Failed to transmit package file")
        }

        let param = #"{"id":"com.ares.defaultName","ipkUrl":"\#(remote)","subscribe":true}"#
        let failure = try await lunaSubscribe(client, "luna://com.webos.appInstallService/dev/install", param, success: "installed|^SUCCESS")
        _ = try? await client.executeCommand("/bin/rm -f \(sh(remote))")
        if let failure { throw toolFailure(emit, "ares-install", "[com.webos.appInstallService failure]: luna-send command failed \(failure)") }
        emit("stdout", "Success")
    }
}
