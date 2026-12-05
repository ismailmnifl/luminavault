import SwiftUI
import UIKit

struct ContentView: View {
    @ObservedObject var config = AppConfig.shared
    @Environment(\.scenePhase) private var scenePhase

    @State private var selectedTab = 0
    @State private var pcOnline = false
    @State private var health: HealthResponse? = nil
    @State private var vaultToken: String? = nil

    @State private var externalSearchQuery = ""
    @State private var externalLibraryView = ""
    @State private var showQRScanner = false
    @State private var showSettings = false
    @State private var didAutoSyncThisSession = false

    init() {
        let appearance = UITabBarAppearance()
        appearance.configureWithDefaultBackground()
        appearance.backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 15 / 255, green: 23 / 255, blue: 42 / 255, alpha: 0.96)   // #0F172A
                : UIColor(red: 255 / 255, green: 255 / 255, blue: 255 / 255, alpha: 0.96)
        }
        appearance.shadowColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 55 / 255, green: 65 / 255, blue: 81 / 255, alpha: 0.55)  // #374151
                : UIColor.black.withAlphaComponent(0.06)
        }
        UITabBar.appearance().standardAppearance = appearance
        UITabBar.appearance().scrollEdgeAppearance = appearance
    }

    private var shouldShowPrivacyShield: Bool {
        scenePhase != .active && (vaultToken != nil || selectedTab == 4)
    }

    var body: some View {
        ZStack {
            TabView(selection: $selectedTab) {
                SyncView(
                    pcOnline: pcOnline,
                    health: health,
                    onRefreshHealth: {
                        Task { await pollHealth() }
                    },
                    onOpenQR: { showQRScanner = true },
                    onOpenSettings: { showSettings = true },
                    onOpenLibraryView: { viewName in
                        externalLibraryView = viewName
                        selectedTab = 1
                    }
                )
                .tabItem {
                    Label("Sync", systemImage: "icloud.and.arrow.up.fill")
                }
                .tag(0)

                LibraryView(
                    pcOnline: pcOnline,
                    externalSearchQuery: $externalSearchQuery,
                    externalLibraryView: $externalLibraryView
                )
                .tabItem {
                    Label("Photos", systemImage: "photo.on.rectangle.angled")
                }
                .tag(1)

                PeopleView(pcOnline: pcOnline) { smartQuery in
                    externalSearchQuery = smartQuery
                    selectedTab = 1
                }
                .tabItem {
                    Label("People", systemImage: "rectangle.stack.person.crop")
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
            .tint(Color.lvPrimary)
            .preferredColorScheme(config.appearance.colorScheme)
            .fullScreenCover(isPresented: $showQRScanner) {
                QRScannerView {
                    Task {
                        await pollHealth()
                        if config.autoSyncOnOpen {
                            await PhotoSyncManager.shared.scanLibraryAndDiff(autoStartSync: true)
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

            if shouldShowPrivacyShield {
                ZStack {
                    Rectangle()
                        .fill(.ultraThinMaterial)
                        .ignoresSafeArea()
                    Color.lvBg.opacity(0.7)
                        .ignoresSafeArea()
                    VStack(spacing: 14) {
                        Image(systemName: "lock.shield.fill")
                            .font(.system(size: 52))
                            .foregroundStyle(Color.lvPrimary)
                        Text("LuminaVault")
                            .font(.title3.weight(.bold))
                            .foregroundStyle(Color.lvText)
                        Text("Private Vault Protected")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                    }
                }
                .transition(.opacity)
                .zIndex(999)
            }
        }
        .animation(.easeInOut(duration: 0.18), value: shouldShowPrivacyShield)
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

            if wasOffline {
                Task {
                    await OfflineManager.shared.syncPendingProgress()
                }
            }

            if (wasOffline || !didAutoSyncThisSession) && config.autoSyncOnOpen {
                didAutoSyncThisSession = true
                Task {
                    await PhotoSyncManager.shared.scanLibraryAndDiff(autoStartSync: true)
                }
            }
        } catch {
            self.pcOnline = false
        }
    }
}