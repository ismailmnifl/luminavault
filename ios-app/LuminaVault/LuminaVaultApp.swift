import SwiftUI
import UIKit
import BackgroundTasks

final class LuminaAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        if identifier == BackgroundUploader.sessionIdentifier {
            BackgroundUploader.shared.setBackgroundCompletionHandler(completionHandler)
        } else {
            completionHandler()
        }
    }
}

@main
struct LuminaVaultApp: App {
    @UIApplicationDelegateAdaptor(LuminaAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject private var config = AppConfig.shared

    init() {
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: "com.luminavault.app.sync",
            using: nil
        ) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Self.handleBackgroundSync(task: refreshTask)
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(config.appearance.colorScheme)
                .onOpenURL { url in
                    _ = AppConfig.shared.applyPairingURL(url.absoluteString)
                }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background {
                Self.scheduleBackgroundSync()
            }
        }
    }

    private static func scheduleBackgroundSync() {
        let request = BGAppRefreshTaskRequest(identifier: "com.luminavault.app.sync")
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    private static func handleBackgroundSync(task: BGAppRefreshTask) {
        scheduleBackgroundSync()
        let syncOperation = Task { @MainActor in
            if AppConfig.shared.isConfigured && AppConfig.shared.autoSyncOnOpen {
                await PhotoSyncManager.shared.runBackgroundSync()
            }
            task.setTaskCompleted(success: !Task.isCancelled)
        }
        task.expirationHandler = {
            syncOperation.cancel()
            Task { @MainActor in
                PhotoSyncManager.shared.stopSync()
            }
        }
    }
}