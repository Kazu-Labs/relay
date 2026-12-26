import AppKit
import ServiceManagement
#if RELAY_SPARKLE
import Sparkle
#endif

struct Installation: Decodable {
    let node: String
    let cli: String
    let path: String
    let guide: String
}

@main
@MainActor
final class RelayMenu: NSObject, NSApplicationDelegate {
    private var item: NSStatusItem!
    private var child: Process?
    private var activeMode: String?
    private var dashboards: [String: Process] = [:]
    private var connection = "Starting"
    private var quitting = false
    private var stopping = false
    private var restartAttempts = 0
    private var restartTimer: Timer?
    private var started = Date.distantPast
    #if RELAY_SPARKLE
    private var updater: SPUStandardUpdaterController?
    #endif
    private let defaults = UserDefaults.standard

    static func main() {
        let app = NSApplication.shared
        let delegate = RelayMenu()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    private var installation: Installation? {
        guard let url = Bundle.main.url(forResource: "installation", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        guard let config = try? JSONDecoder().decode(Installation.self, from: data) else { return nil }
        func path(_ s: String) -> String {
            s.hasPrefix("/") ? s : url.deletingLastPathComponent().appendingPathComponent(s).standardizedFileURL.path
        }
        let user = FileManager.default.homeDirectoryForCurrentUser.path
        return Installation(node: path(config.node), cli: path(config.cli),
                            path: config.path.replacingOccurrences(of: "$HOME", with: user), guide: path(config.guide))
    }

    private func home(_ cloud: Bool) -> URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(cloud ? ".relay-cloud" : ".relay", isDirectory: true)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if RELAY_SPARKLE
        updater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        #endif
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        refresh()
        if defaults.bool(forKey: "resumeOnOpen"),
           let mode = defaults.string(forKey: "lastMode"), ["awake", "cloud"].contains(mode) {
            start(mode)
        } else if FileManager.default.fileExists(atPath: home(false).appendingPathComponent(".env").path) || !FileManager.default.fileExists(atPath: home(true).appendingPathComponent(".env").path) {
            dashboard("awake")
        }
    }

    private func refresh() {
        let menu = NSMenu()
        menu.autoenablesItems = false
        func add(_ label: String, _ action: Selector?, enabled: Bool = true) -> NSMenuItem {
            let entry = menu.addItem(withTitle: label, action: action, keyEquivalent: "")
            entry.target = self
            entry.isEnabled = enabled && action != nil
            return entry
        }
        let mode = activeMode == "cloud" ? "Cloud worker" : "Keep awake"
        let state = stopping ? "Stopping…" : activeMode == nil ? "Menu listener stopped" : "\(mode) · \(connection)"
        item.button?.title = activeMode == nil ? "Relay" : "Relay •"
        item.button?.toolTip = state
        _ = add(state, nil)
        menu.addItem(.separator())
        _ = add("Mac dashboard and setup…", #selector(macDashboard))
        _ = add("Cloud dashboard and setup…", #selector(cloudDashboard))
        menu.addItem(.separator())
        #if RELAY_SPARKLE
        _ = add("Check for Updates…", #selector(updateApp))
        let automatic = add("Check automatically", #selector(toggleUpdates))
        automatic.state = updater?.updater.automaticallyChecksForUpdates == true ? .on : .off
        let install = add("Install updates automatically", #selector(toggleInstall))
        install.state = updater?.updater.automaticallyDownloadsUpdates == true ? .on : .off
        menu.addItem(.separator())
        #endif
        if restartTimer != nil {
            _ = add("Restart pending · Cancel", #selector(cancelRestart))
        }
        _ = add("Start on this Mac · Keep awake", #selector(awake), enabled: child == nil)
        _ = add("Start cloud-assisted worker", #selector(cloud), enabled: child == nil)
        _ = add("Stop local process", #selector(stop), enabled: child != nil && !stopping)
        if #available(macOS 13.0, *) {
            let login = add("Open Relay at login", #selector(toggleLogin))
            login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        }
        let restart = add("Recover after a listener crash", #selector(toggleRecovery))
        restart.state = defaults.bool(forKey: "recoverListener") ? .on : .off
        let resume = add("Resume last mode on open", #selector(toggleResume))
        resume.state = defaults.bool(forKey: "resumeOnOpen") ? .on : .off
        menu.addItem(.separator())
        _ = add("Show Mac settings", #selector(macSettings))
        _ = add("Show cloud worker settings", #selector(cloudSettings))
        _ = add("Setup guide", #selector(guide))
        menu.addItem(.separator())
        _ = add("Quit Relay", #selector(quit))
        item.menu = menu
    }

    private func alert(_ text: String) {
        let box = NSAlert()
        box.messageText = "Relay"
        box.informativeText = text
        NSApp.activate(ignoringOtherApps: true)
        box.runModal()
    }

    private func process(_ config: Installation, _ root: URL, _ args: [String]) -> Process {
        let runner = Process()
        runner.executableURL = URL(fileURLWithPath: config.node)
        runner.arguments = [config.cli] + args
        runner.currentDirectoryURL = root
        var env = ProcessInfo.processInfo.environment.filter { ["HOME","USER","LOGNAME","TMPDIR","LANG"].contains($0.key) }
        env["PATH"] = config.path
        env["RELAY_HOME"] = root.path
        runner.environment = env
        runner.standardInput = FileHandle.nullDevice
        runner.standardOutput = FileHandle.nullDevice
        runner.standardError = FileHandle.nullDevice
        return runner
    }
    @objc private func macDashboard() { dashboard("awake") }
    @objc private func cloudDashboard() { dashboard("cloud") }
    private func dashboard(_ mode: String) {
        guard let config = installation else { alert("Check the Relay installation."); return }
        let root = home(mode == "cloud")
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
            if let old = dashboards[mode], old.isRunning { old.terminate() }
            let runner = process(config, root, ["dashboard", "--mode", mode, "--open", "--wizard"])
            try runner.run()
            dashboards[mode] = runner
        } catch { alert("Could not launch the local dashboard. Check the installation.") }
    }

    #if RELAY_SPARKLE
    @objc private func updateApp() { updater?.checkForUpdates(nil) }
    @objc private func toggleUpdates() {
        guard let u = updater?.updater else { return }
        u.automaticallyChecksForUpdates.toggle()
        if !u.automaticallyChecksForUpdates { u.automaticallyDownloadsUpdates = false }
        refresh()
    }
    @objc private func toggleInstall() {
        guard let u = updater?.updater else { return }
        u.automaticallyDownloadsUpdates.toggle()
        if u.automaticallyDownloadsUpdates { u.automaticallyChecksForUpdates = true }
        refresh()
    }
    #endif
    @objc private func cancelRestart() {
        restartTimer?.invalidate()
        restartTimer = nil
        refresh()
    }
    @objc private func toggleRecovery() {
        defaults.set(!defaults.bool(forKey: "recoverListener"), forKey: "recoverListener")
        cancelRestart()
    }
    @objc private func retryStart(_ timer: Timer) {
        guard !quitting, let mode = timer.userInfo as? String else { return }
        restartTimer = nil
        start(mode)
    }
    private func start(_ mode: String) {
        cancelRestart()
        guard child == nil else { return }
        guard let config = installation else { alert("Rebuild the Relay app from the checkout."); return }
        let root = home(mode == "cloud")
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent(".env").path) else {
            dashboard(mode)
            return
        }
        let runner = process(config, root, ["start", "--mode", mode])
        connection = "Starting"
        do {
            try runner.run()
            started = Date()
            child = runner
            activeMode = mode
            defaults.set(mode, forKey: "lastMode")
            refresh()
            // Check the local process only. No network or model calls.
            Timer.scheduledTimer(timeInterval: 1, target: self, selector: #selector(checkChild(_:)),
                                 userInfo: nil, repeats: true)
        } catch { alert("Could not launch Node. Check the checkout path and rebuild Relay.") }
    }

    @objc private func checkChild(_ timer: Timer) {
        guard let runner = child else { timer.invalidate(); return }
        if runner.isRunning {
            let file = home(activeMode == "cloud").appendingPathComponent("runtime.json")
            var next = "Connecting"
            if let data = try? Data(contentsOf: file),
               let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let pid = info["pid"] as? NSNumber, pid.int32Value == runner.processIdentifier,
               let at = info["at"] as? Double, let state = info["state"] as? String {
                next = Date().timeIntervalSince1970 - at / 1000 > 15 ? "No heartbeat" : state.capitalized
            }
            if next == "Connected" && Date().timeIntervalSince(started) > 300 { restartAttempts = 0 }
            if connection != next { connection = next; refresh() }
            return
        }
        timer.invalidate()
        let last = activeMode
        let failed = !stopping && runner.terminationStatus != 0
        child = nil
        activeMode = nil
        stopping = false
        refresh()
        if quitting { NSApp.reply(toApplicationShouldTerminate: true) }
        else if failed, let mode = last, defaults.bool(forKey: "recoverListener"),
                connection != "Locked", connection != "Starting", restartAttempts < 3 {
            let delay = [5.0, 20.0, 60.0][restartAttempts]
            restartAttempts += 1
            restartTimer = Timer.scheduledTimer(timeInterval: delay, target: self, selector: #selector(retryStart(_:)), userInfo: mode, repeats: false)
            refresh()
        }
        else if failed { alert("The local process stopped. Open Setup and check the listener and subscription logins.") }
    }

    @objc private func stop() {
        guard let runner = child, runner.isRunning, !stopping else { return }
        stopping = true
        runner.terminate()
        refresh()
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        for runner in dashboards.values where runner.isRunning { runner.terminate() }
        if child == nil { return .terminateNow }
        quitting = true
        stop()
        return .terminateLater
    }
    @objc private func awake() { start("awake") }
    @objc private func cloud() { start("cloud") }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func toggleLogin() {
        guard #available(macOS 13.0, *) else { return }
        let service = SMAppService.mainApp
        do {
            if service.status == .enabled { try service.unregister() }
            else if service.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            else {
                try service.register()
                if service.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            }
        } catch { alert("Check System Settings → General → Login Items and make sure Relay is installed in Applications.") }
        refresh()
    }
    @objc private func toggleResume() {
        defaults.set(!defaults.bool(forKey: "resumeOnOpen"), forKey: "resumeOnOpen")
        refresh()
    }
    @objc private func macSettings() { NSWorkspace.shared.activateFileViewerSelecting([home(false).appendingPathComponent(".env")]) }
    @objc private func cloudSettings() { NSWorkspace.shared.activateFileViewerSelecting([home(true).appendingPathComponent(".env")]) }
    @objc private func guide() {
        if let config = installation { NSWorkspace.shared.open(URL(fileURLWithPath: config.guide)) }
    }
}
