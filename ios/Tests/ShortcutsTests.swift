import XCTest
@testable import Nuvio_TV_Installer

/// Set TEST_RUNNER_NUVIO_TV_IP=<ip> when running `xcodebuild test` to also check a real Samsung TV (read-only).
@MainActor
final class ShortcutsTests: XCTestCase {
    override func tearDown() {
        UserDefaults.standard.removeObject(forKey: NuvioTV.ipKey)
        InstallLock.busy = false
    }

    func testHeadlessCoreReadsPackageMetadata() async throws {
        let xml = #"<widget xmlns:tizen="http://tizen.org/ns/widgets" version="1.5.2"><tizen:application id="NuvioTV001.NuvioTV" package="NuvioTV001" required_version="4.0"/></widget>"#
        let result = try await HeadlessCore.shared.call("return await __nuvioCore.metadata(entries)",
                                                        ["entries": ["config.xml": ["dir": false, "text": xml]]]) as? [String: Any]
        XCTAssertEqual(result?["version"] as? String, "1.5.2")
        XCTAssertEqual(result?["packageId"] as? String, "NuvioTV001")
    }

    func testHeadlessCoreRejectsInvalidPackage() async {
        do {
            _ = try await HeadlessCore.shared.call("return await __nuvioCore.metadata(entries)", ["entries": [String: Any]()])
            XCTFail("expected an error")
        } catch {
            XCTAssertTrue(errorMessage(error).contains("config.xml"), errorMessage(error))
        }
    }

    func testUpdateAvailability() {
        XCTAssertTrue(NuvioTV.isUpdateAvailable(installed: "1.5.1", latest: "1.5.2"))
        XCTAssertTrue(NuvioTV.isUpdateAvailable(installed: "", latest: "1.5.2"))
        XCTAssertFalse(NuvioTV.isUpdateAvailable(installed: "1.5.2", latest: "1.5.2"))
        XCTAssertFalse(NuvioTV.isUpdateAvailable(installed: "1.6.0", latest: "1.5.2"))
    }

    func testUnreachableTVReturnsResultWithinTimeout() async {
        let start = Date()
        let status = await NuvioTV.check(ip: "192.0.2.1", latest: false) // TEST-NET-1, never routed
        XCTAssertFalse(status.reachable)
        XCTAssertEqual(status.tvIP, "192.0.2.1")
        XCTAssertNil(UserDefaults.standard.string(forKey: NuvioTV.ipKey), "a failed connection must not replace the saved TV")
        XCTAssertFalse(status.message.isEmpty)
        XCTAssertFalse(status.diagnostics.isEmpty)
        XCTAssertLessThan(Date().timeIntervalSince(start), 25, "must fit the 30 s background limit")
    }

    func testRefusedConnectionIsReported() async {
        let status = await NuvioTV.check(ip: "127.0.0.1", latest: false)
        XCTAssertFalse(status.reachable)
        XCTAssertTrue(status.message.contains("sdb devices") || status.diagnostics.contains("refused"), status.diagnostics)
    }

    func testMissingSavedTV() async {
        let status = await NuvioTV.check(ip: nil, latest: false)
        XCTAssertTrue(status.message.contains("No Samsung TV is saved"), status.message)
    }

    func testCheckUpdateReportsLatestStableEvenWhenTVIsUnreachable() async {
        let status = await NuvioTV.check(ip: "192.0.2.1", latest: true)
        XCTAssertFalse(status.latestVersion.isEmpty, status.message)
        XCTAssertFalse(status.reachable)
    }

    func testConcurrentInstallIsRefused() async {
        InstallLock.busy = true
        do {
            _ = try await NuvioTV.update(ip: "192.0.2.1", log: IntentLog())
            XCTFail("expected an error")
        } catch {
            XCTAssertTrue(errorMessage(error).contains("already running"), errorMessage(error))
        }
    }

    func testUpdateFailsWhenTVIsUnreachable() async {
        do {
            _ = try await NuvioTV.update(ip: "192.0.2.1", log: IntentLog())
            XCTFail("expected an error")
        } catch {
            XCTAssertFalse(InstallLock.busy, "the lock must be released for a retry")
        }
    }

    func testImportsDesktopCertificateWithoutReplacingExisting() async throws {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let source = documents.appendingPathComponent("test-\(UUID().uuidString).json")
        let config: [String: Any] = ["authorCert": UUID().uuidString, "distributorCert": "d", "password": "p", "duid": "TESTDUID0001"]
        try JSONSerialization.data(withJSONObject: config).write(to: source)
        let log = IntentLog()
        NuvioTV.samsung(log).importCertificates()
        let imported = Samsung.certDirectory.appendingPathComponent("imported-\(Samsung.fingerprint(config).prefix(16)).json")
        defer { try? FileManager.default.removeItem(at: imported) }
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
        XCTAssertEqual(Samsung.readConfig(imported)?["duid"] as? String, "TESTDUID0001")
    }

    func testRealTVConnection() async throws {
        guard let ip = ProcessInfo.processInfo.environment["NUVIO_TV_IP"], !ip.isEmpty else { throw XCTSkip("NUVIO_TV_IP not set") }
        let status = await NuvioTV.check(ip: ip, latest: true)
        print("REAL TV STATUS: reachable=\(status.reachable) tizen=\(status.tizenVersion) installed=\(status.installedVersion) latest=\(status.latestVersion) updateAvailable=\(status.updateAvailable) certSaved=\(status.certificateSaved) certExpires=\(status.certificateExpires)\n\(status.message)\n\(status.diagnostics)")
        XCTAssertTrue(status.reachable, status.message)
        XCTAssertFalse(status.duid.isEmpty)
        XCTAssertFalse(status.latestVersion.isEmpty)
    }

    /// Read-only on the TV: downloads, validates and signs the latest release with the saved certificate, never pushes it.
    func testRealTVSignsLatestReleaseWithoutInstalling() async throws {
        guard let ip = ProcessInfo.processInfo.environment["NUVIO_TV_IP"], !ip.isEmpty else { throw XCTSkip("NUVIO_TV_IP not set") }
        let status = await NuvioTV.check(ip: ip, latest: true)
        guard status.certificateSaved else { throw XCTSkip("no Samsung certificate imported") }
        XCTAssertFalse(status.certificateExpired)
        let log = IntentLog(), samsung = NuvioTV.samsung(log)
        let package = try await Releases.resolveAsset(NuvioTV.config, log.emit, platform: "tizen", releaseId: status.releaseId)
        let t = try await samsung.connectTransport(ip)
        defer { t.close() }
        let start = Date()
        let (prepared, _, candidates, _) = try await samsung.prepare(t, package, [:])
        let signed = try await samsung.resign(prepared, try XCTUnwrap(candidates.first).config)
        print("SIGNED WGT: \(signed.path) in \(Date().timeIntervalSince(start)) s, certificate expires \(status.certificateExpires)")
    }
}
