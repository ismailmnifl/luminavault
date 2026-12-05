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

    private let tabItems: [(Int, String, String)] = [
        (0, "Sync", "icloud.and.arrow.up.fill"),
        (1, "Photos", "photo.on.rectangle.angled"),
        (2, "People", "rectangle.stack.person.crop"),
        (3, "Watch", "film.stack.fill"),
        (4, "Docs", "doc.text.fill"),
        (5, "Vault", "lock.shield.fill")
    ]

    private var shouldShowPrivacyShield: Bool {
        scenePhase != .active && (vaultToken != nil || selectedTab == 5)
    }

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                Group {
                    switch selectedTab {
                    case 0:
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
                    case 1:
                        LibraryView(
                            pcOnline: pcOnline,
                            externalSearchQuery: $externalSearchQuery,
                            externalLibraryView: $externalLibraryView
                        )
                    case 2:
                        PeopleView(pcOnline: pcOnline) { smartQuery in
                            externalSearchQuery = smartQuery
                            selectedTab = 1
                        }
                    case 3:
                        WatchView(pcOnline: pcOnline)
                    case 4:
                        DocumentsView(pcOnline: pcOnline)
                    default:
                        VaultView(pcOnline: pcOnline, vaultToken: $vaultToken)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                // Custom 6-item bottom bar (prevents iOS "More" tab collapse)
                HStack(spacing: 0) {
                    ForEach(tabItems, id: \.0) { idx, title, icon in
                        let active = selectedTab == idx
                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            selectedTab = idx
                        } label: {
                            VStack(spacing: 3) {
                                Image(systemName: icon)
                                    .font(.system(size: 17, weight: active ? .semibold : .regular))
                                Text(title)
                                    .font(.system(size: 10, weight: active ? .semibold : .medium))
                            }
                            .foregroundStyle(active ? Color.lvPrimary : Color.lvMuted)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 6)
                .background(Color.lvSidebar.ignoresSafeArea(edges: .bottom))
                .overlay(alignment: .top) {
                    Rectangle().fill(Color.lvBorder).frame(height: 0.5)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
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