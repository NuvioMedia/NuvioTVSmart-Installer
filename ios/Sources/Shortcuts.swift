import AppIntents
import Foundation
import JavaScriptCore
import os

/// nuvio-core.js (the desktop signing/certificate code) in a JSContext: Shortcuts runs actions in the
/// background, where the UI's WebView does not exist.
@MainActor
final class HeadlessCore {
    static let shared = HeadlessCore()
    private let context = JSContext()!
    private var busy = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    private init() {
        let web = Bundle.main.url(forResource: "web", withExtension: nil)!
        context.evaluateScript("var window = globalThis, self = globalThis;") // the bundle targets a WebView
        context.evaluateScript(try! String(contentsOf: web.appendingPathComponent("nuvio-core.js"), encoding: .utf8))
        // Same contract as WKWebView.callAsyncJavaScript: `body` sees each argument as a local variable.
        context.evaluateScript("var __nuvioRun = (body, args) => Function(...Object.keys(args), 'return (async () => {' + body + '})()')(...Object.values(args));")
    }

    /// One JS execution at a time: a Check can overlap an Update from another automation.
    private func acquire() async {
        if !busy { busy = true; return }
        await withCheckedContinuation { waiters.append($0) }
    }

    private func release() {
        if waiters.isEmpty { busy = false } else { waiters.removeFirst().resume() }
    }

    func call(_ body: String, _ args: [String: Any]) async throws -> Any? {
        await acquire()
        defer { release() }
        context.exception = nil
        guard let promise = context.objectForKeyedSubscript("__nuvioRun").call(withArguments: [body, args]), context.exception == nil else {
            throw InstallerError("Signing core failed: \(context.exception?.toString() ?? "unknown error")")
        }
        return try await withCheckedThrowingContinuation { cont in
            let resolve: @convention(block) (JSValue) -> Void = { cont.resume(returning: $0.isUndefined || $0.isNull ? nil : $0.toObject()) }
            let reject: @convention(block) (JSValue) -> Void = { error in
                let message = error.forProperty("message")
                cont.resume(throwing: InstallerError(message?.isString == true ? message!.toString() : error.toString()))
            }
            // Promise jobs run before invokeMethod returns; the core never waits on timers.
            promise.invokeMethod("then", withArguments: [JSValue(object: resolve, in: context)!, JSValue(object: reject, in: context)!])
        }
    }
}

/// One install at a time, whether started from the app or from Shortcuts.
@MainActor
enum InstallLock {
    static var busy = false
}

/// Collects the installer log for the Shortcuts result and Console, and drives the intent progress.
final class IntentLog: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []
    private let logger = Logger(subsystem: "com.nuvio.installer", category: "shortcuts")
    var progress: Progress?

    func emit(_ type: String, _ text: String) {
        logger.log("[\(type, privacy: .public)] \(text, privacy: .public)")
        lock.lock(); defer { lock.unlock() }
        lines.append("[\(type)] \(text)")
        if let progress, progress.completedUnitCount < 95 { progress.completedUnitCount += 1 }
    }

    var text: String { lock.lock(); defer { lock.unlock() }; return lines.suffix(60).joined(separator: "\n") }
}

/// The installer logic the Shortcuts actions share.
@MainActor
enum NuvioTV {
    static let ipKey = "samsungTVIP"

    static let config: InstallerConfig = {
        let url = Bundle.main.url(forResource: "installer.config", withExtension: "json", subdirectory: "web")!
        return try! JSONDecoder().decode(InstallerConfig.self, from: Data(contentsOf: url))
    }()

    static func samsung(_ log: IntentLog) -> Samsung {
        Samsung(config: config, emit: log.emit, core: { try await HeadlessCore.shared.call($0, $1) },
                auth: { throw InstallerError("No Samsung certificate is saved for this TV. Copy the desktop installer certificate into the app, or run Install / Update in the app once.") })
    }

    /// An empty IP uses the saved TV; a given one is saved by `inspect` once the TV answers.
    static func resolveIP(_ ip: String?) throws -> String {
        if let ip = ip?.trimmed, !ip.isEmpty { return ip }
        guard let saved = UserDefaults.standard.string(forKey: ipKey), !saved.isEmpty else {
            throw InstallerError("No Samsung TV is saved. Enter the TV IP address in the action, or run a Samsung action in the app once.")
        }
        return saved
    }

    static func isUpdateAvailable(installed: String, latest: String) -> Bool {
        installed.isEmpty || (compareTizenVersions(installed, latest) ?? 0) < 0
    }

    /// Fills `status` step by step so a failure still returns everything learned before it.
    static func inspect(_ status: inout NuvioTVStatus, ip: String?, latest: Bool, log: IntentLog) async throws {
        if latest {
            let release = (try await HTTP.fetchJson(try Releases.releaseUrl(config, nil).0)) as? [String: Any] ?? [:]
            status.releaseId = "\(release["id"] ?? "")"
            status.latestVersion = (release["tag_name"] as? String ?? "").replacingRegex("^v", with: "")
        }
        status.tvIP = try resolveIP(ip)
        let samsung = samsung(log)
        let t = try await samsung.connectTransport(status.tvIP)
        UserDefaults.standard.set(status.tvIP, forKey: ipKey) // a typo must not replace the TV later actions use
        defer { t.close() }
        status.reachable = true
        status.duid = try await samsung.getDuid(t)
        status.tizenVersion = await samsung.readPlatformVersion(t)
        status.installedVersion = (try await samsung.findInstalled(t, samsung.configuredIds)?["app_version"] ?? "").trimmed

        var invalid: [URL] = []
        let saved = await samsung.readCandidates(duid: status.duid, target: t.target, invalid: &invalid,
                                                  needsProfile: Samsung.isTizenNeedingDeviceProfile(status.tizenVersion)).first?.config
        status.certificateSaved = saved != nil
        if let saved {
            let expiry = try await HeadlessCore.shared.call("return __nuvioCore.certificateExpiry(a, d, p)",
                ["a": saved["authorCert"] as? String ?? "", "d": saved["distributorCert"] as? String ?? "", "p": saved["password"] as? String ?? ""]) as? String ?? ""
            status.certificateExpires = String(expiry.prefix(10))
            status.certificateExpired = !expiry.isEmpty && parseISODate(expiry) < Date().timeIntervalSince1970 * 1000
        }
        if latest { status.updateAvailable = isUpdateAvailable(installed: status.installedVersion, latest: status.latestVersion) }
    }

    /// Check actions report failures in the result instead of throwing, so an automation can branch on them.
    static func check(ip: String?, latest: Bool) async -> NuvioTVStatus {
        let log = IntentLog()
        var status = NuvioTVStatus()
        do {
            try await inspect(&status, ip: ip, latest: latest, log: log)
            status.message = latest
                ? (status.updateAvailable ? "Nuvio TV \(status.latestVersion) is available (installed: \(status.installedVersion.isEmpty ? "none" : status.installedVersion))."
                   : "Nuvio TV \(status.installedVersion) is up to date.")
                : "Samsung TV \(status.tvIP) is reachable\(status.installedVersion.isEmpty ? "; Nuvio TV is not installed" : " with Nuvio TV \(status.installedVersion)")."
        } catch {
            status.message = errorMessage(error)
        }
        status.diagnostics = log.text
        return status
    }

    /// Installs the latest stable release when it is newer than the TV's; throws on any failure.
    static func update(ip: String?, log: IntentLog) async throws -> NuvioTVStatus {
        guard !InstallLock.busy else { throw InstallerError("Another Nuvio installation is already running. Try again when it finishes.") }
        InstallLock.busy = true
        defer { InstallLock.busy = false }

        var status = NuvioTVStatus()
        do {
            try await inspect(&status, ip: ip, latest: true, log: log)
            if !status.updateAvailable {
                status.message = "Nuvio TV \(status.installedVersion) is already up to date."
            } else if !status.certificateSaved {
                throw InstallerError("No Samsung certificate is saved for this TV (DUID \(status.duid)). Copy the desktop installer certificate into the app first; a new certificate cannot update an app signed with another one.")
            } else if status.certificateExpired {
                throw InstallerError("The saved Samsung certificate expired on \(status.certificateExpires). Create a new one in the installer; the TV app was not changed.")
            } else {
                // Pinned to the release checked above; run("update") re-checks the TV version and verifies the install.
                try await samsung(log).run(action: "update", options: ["ip": status.tvIP, "releaseId": status.releaseId])
                status.installedVersion = status.latestVersion
                status.updateAvailable = false
                status.updated = true
                status.message = "Updated Nuvio TV to \(status.latestVersion)."
            }
        } catch {
            throw InstallerError("\(errorMessage(error))\n\nRecent log:\n\(log.text.lines.suffix(8).joined(separator: "\n"))")
        }
        status.diagnostics = log.text
        return status
    }
}

struct NuvioTVStatus: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Nuvio TV Status"
    static let defaultQuery = Query()
    struct Query: EntityQuery {
        func entities(for identifiers: [String]) async throws -> [NuvioTVStatus] { [] } // results are not stored
    }

    var id = UUID().uuidString
    @Property(title: "TV IP Address") var tvIP: String
    @Property(title: "Reachable") var reachable: Bool
    @Property(title: "TV DUID") var duid: String
    @Property(title: "Tizen Version") var tizenVersion: String
    @Property(title: "Installed Version") var installedVersion: String
    @Property(title: "Latest Version") var latestVersion: String
    @Property(title: "Update Available") var updateAvailable: Bool
    @Property(title: "Updated") var updated: Bool
    @Property(title: "Certificate Saved") var certificateSaved: Bool
    @Property(title: "Certificate Expires") var certificateExpires: String
    @Property(title: "Message") var message: String
    @Property(title: "Diagnostics") var diagnostics: String
    var releaseId = ""
    var certificateExpired = false

    init() {
        tvIP = ""; reachable = false; duid = ""; tizenVersion = ""; installedVersion = ""; latestVersion = ""
        updateAvailable = false; updated = false; certificateSaved = false; certificateExpires = ""; message = ""; diagnostics = ""
    }

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(message)") }
}

struct CheckSamsungTVConnectionIntent: AppIntent {
    static let title: LocalizedStringResource = "Check Samsung TV Connection"
    static let description = IntentDescription("Checks that the Samsung TV accepts the Developer Mode connection and reports its DUID, Tizen version, installed Nuvio version and saved certificate.")

    @Parameter(title: "TV IP Address", description: "Leave empty to use the saved TV.")
    var ip: String?

    func perform() async throws -> some IntentResult & ReturnsValue<NuvioTVStatus> & ProvidesDialog {
        let status = await NuvioTV.check(ip: ip, latest: false)
        return .result(value: status, dialog: "\(status.message)")
    }
}

struct CheckNuvioUpdateIntent: AppIntent {
    static let title: LocalizedStringResource = "Check Nuvio Update"
    static let description = IntentDescription("Compares the Nuvio TV version on the Samsung TV with the latest stable release. Installs nothing.")

    @Parameter(title: "TV IP Address", description: "Leave empty to use the saved TV.")
    var ip: String?

    func perform() async throws -> some IntentResult & ReturnsValue<NuvioTVStatus> & ProvidesDialog {
        let status = await NuvioTV.check(ip: ip, latest: true)
        return .result(value: status, dialog: "\(status.message)")
    }
}

struct UpdateNuvioTVIntent: ProgressReportingIntent {
    static let title: LocalizedStringResource = "Update Nuvio TV"
    static let description = IntentDescription("Installs the latest stable Nuvio TV release on the Samsung TV with the saved certificate when it is newer than the installed version. App data and settings are kept.")

    @Parameter(title: "TV IP Address", description: "Leave empty to use the saved TV.")
    var ip: String?

    func perform() async throws -> some IntentResult & ReturnsValue<NuvioTVStatus> & ProvidesDialog {
        progress.totalUnitCount = 100
        let log = IntentLog()
        log.progress = progress
        let ip = ip
        let work = { @MainActor in try await NuvioTV.update(ip: ip, log: log) }
        // The standard background limit is 30 s; iOS 27 extends it for an intent that keeps reporting progress.
        // The release runners still ship Xcode 26, whose SDK lacks the iOS 27 API, so the call is compile-time gated.
        #if compiler(>=6.4)
        let status = if #available(iOS 27, *) { try await performBackgroundTask(operation: work) } else { try await work() }
        #else
        let status = try await work()
        #endif
        progress.completedUnitCount = 100
        return .result(value: status, dialog: "\(status.message)")
    }
}

#if compiler(>=6.4)
@available(iOS 27, *)
extension UpdateNuvioTVIntent: LongRunningIntent {}
#endif

struct NuvioShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: UpdateNuvioTVIntent(), phrases: ["Update Nuvio TV with \(.applicationName)"],
                    shortTitle: "Update Nuvio TV", systemImageName: "arrow.down.circle")
        AppShortcut(intent: CheckNuvioUpdateIntent(), phrases: ["Check Nuvio update with \(.applicationName)"],
                    shortTitle: "Check Nuvio Update", systemImageName: "magnifyingglass")
        AppShortcut(intent: CheckSamsungTVConnectionIntent(), phrases: ["Check Samsung TV connection with \(.applicationName)"],
                    shortTitle: "Check TV Connection", systemImageName: "tv")
    }
}
