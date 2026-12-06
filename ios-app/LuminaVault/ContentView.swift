import SwiftUI
import UIKit
import LocalAuthentication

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
    @State private var isAppLocked = AppConfig.shared.appLockEnabled && !(AppConfig.shared.appLockPin ?? "").isEmpty

    private let tabItems: [(Int, String, String)] = [
        (0, "Sync", "icloud.and.arrow.up.fill"),
        (1, "Photos", "photo.on.rectangle.angled"),
        (2, "People", "rectangle.stack.person.crop"),
        (3, "Watch", "film.stack.fill"),
        (4, "Docs", "doc.text.fill"),
        (5, "Vault", "lock.shield.fill")
    ]

    private var shouldShowPrivacyShield: Bool {
        scenePhase != .active && (vaultToken != nil || selectedTab == 5 || (config.appLockEnabled && !(config.appLockPin ?? "").isEmpty))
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

            if isAppLocked && config.appLockEnabled && !(config.appLockPin ?? "").isEmpty {
                AppLockGateView(
                    expectedPin: config.appLockPin ?? "",
                    useFaceID: config.appLockUseFaceID,
                    onUnlocked: {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            isAppLocked = false
                        }
                    }
                )
                .transition(.opacity)
                .zIndex(998)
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
        .task(id: vaultToken) {
            guard let tok = vaultToken else { return }
            try? await Task.sleep(nanoseconds: 300_000_000_000)
            if !Task.isCancelled && vaultToken == tok {
                vaultToken = nil
                try? await APIClient.shared.lockVault(token: tok)
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background {
                if config.appLockEnabled && !(config.appLockPin ?? "").isEmpty {
                    isAppLocked = true
                }
                if let tok = vaultToken {
                    vaultToken = nil
                    Task { try? await APIClient.shared.lockVault(token: tok) }
                }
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

private struct AppLockGateView: View {
    let expectedPin: String
    let useFaceID: Bool
    let onUnlocked: () -> Void

    @State private var pinInput = ""
    @State private var errorMsg: String? = nil
    @State private var didAutoPromptBiometrics = false

    var body: some View {
        ZStack {
            Color.lvBg.ignoresSafeArea()
            VStack(spacing: 22) {
                ZStack {
                    RoundedRectangle(cornerRadius: 22)
                        .fill(LinearGradient.lvPrimary)
                        .frame(width: 72, height: 72)
                    Image(systemName: "lock.fill")
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(.white)
                }

                VStack(spacing: 6) {
                    Text("LuminaVault is Locked")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.lvText)
                    Text("Enter your App PIN\(useFaceID ? " or use Face ID" : "") to continue.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                }

                SecureField("Enter App PIN", text: $pinInput)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.center)
                    .font(.title3.weight(.bold).monospacedDigit())
                    .padding(.horizontal, 18)
                    .padding(.vertical, 14)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .frame(maxWidth: 260)
                    .onSubmit { verifyPin() }

                if let err = errorMsg {
                    Text(err)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvRose)
                }

                VStack(spacing: 10) {
                    Button {
                        verifyPin()
                    } label: {
                        Text("Unlock")
                            .font(.subheadline.weight(.bold))
                            .frame(maxWidth: 260)
                            .padding(.vertical, 13)
                            .background(LinearGradient.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                    .disabled(pinInput.isEmpty)

                    if useFaceID {
                        Button {
                            Task { await authenticateFaceID() }
                        } label: {
                            Label("Unlock with Face ID", systemImage: "faceid")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: 260)
                                .padding(.vertical, 12)
                                .background(Color.lvCard)
                                .foregroundStyle(Color.lvPrimary)
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }
            }
            .padding(24)
        }
        .task {
            if useFaceID && !didAutoPromptBiometrics {
                didAutoPromptBiometrics = true
                await authenticateFaceID()
            }
        }
    }

    private func verifyPin() {
        if pinInput.trimmingCharacters(in: .whitespacesAndNewlines) == expectedPin {
            errorMsg = nil
            onUnlocked()
        } else {
            errorMsg = "Incorrect App PIN"
            pinInput = ""
        }
    }

    private func authenticateFaceID() async {
        let context = LAContext()
        var err: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) else {
            return
        }
        do {
            let ok = try await context.evaluatePolicy(
                .deviceOwnerAuthenticationWithBiometrics,
                localizedReason: "Unlock LuminaVault"
            )
            if ok {
                await MainActor.run { onUnlocked() }
            }
        } catch {
            // User cancelled Face ID
        }
    }
}