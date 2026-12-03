import SwiftUI

struct ContentView: View {
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared

    @State private var selectedTab = 0
    @State private var pcOnline = false
    @State private var health: HealthResponse? = nil
    @State private var vaultToken: String? = nil

    @State private var externalSearchQuery = ""
    @State private var showQRScanner = false
    @State private var showSettings = false
    @State private var didAutoSyncThisSession = false

    var body: some View {
        TabView(selection: $selectedTab) {
            SyncView(
                pcOnline: pcOnline,
                health: health,
                onRefreshHealth: {
                    Task { await pollHealth() }
                },
                onOpenQR: { showQRScanner = true },
                onOpenSettings: { showSettings = true }
            )
            .tabItem {
                Label("Sync", systemImage: "icloud.and.arrow.up.fill")
            }
            .tag(0)

            LibraryView(
                pcOnline: pcOnline,
                externalSearchQuery: $externalSearchQuery
            )
            .tabItem {
                Label("Library", systemImage: "photo.on.rectangle.angled")
            }
            .tag(1)

            PeopleView(pcOnline: pcOnline) { smartQuery in
                externalSearchQuery = smartQuery
                selectedTab = 1
            }
            .tabItem {
                Label("People", systemImage: "person.2.fill")
            }
            .tag(2)

            WatchView(pcOnline: pcOnline)
                .tabItem {
                    Label("Watch", systemImage: "film.stack.fill")
                }
                .tag(3)

            VaultView(pcOnline: pcOnline, vaultToken: $vaultToken)
                .tabItem {
                    Label("Vault", systemImage: "lock.shield.fill")
                }
                .tag(4)
        }
        .tint(.indigo)
        .preferredColorScheme(.dark)
        .fullScreenCover(isPresented: $showQRScanner) {
            QRScannerView {
                Task {
                    await pollHealth()
                    if config.autoSyncOnOpen {
                        await syncManager.scanLibraryAndDiff(autoStartSync: true)
                    }
                }
            }
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(
                onOpenQR: { showQRScanner = true },
                onSaved: {
                    Task { await pollHealth() }
                }
            )
        }
        .task {
            while !Task.isCancelled {
                await pollHealth()
                try? await Task.sleep(nanoseconds: 6_000_000_000)
            }
        }
    }

    private func pollHealth() async {
        guard config.isConfigured else {
            pcOnline = false
            return
        }
        do {
            let h = try await APIClient.shared.health()
            let wasOffline = !pcOnline
            self.health = h
            self.pcOnline = true

            if (wasOffline || !didAutoSyncThisSession) && config.autoSyncOnOpen {
                didAutoSyncThisSession = true
                Task {
                    await syncManager.scanLibraryAndDiff(autoStartSync: true)
                }
            }
        } catch {
            self.pcOnline = false
        }
    }
}