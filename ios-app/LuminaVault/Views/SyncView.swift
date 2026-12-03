import SwiftUI
import Photos

struct SyncView: View {
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared

    let pcOnline: Bool
    let health: HealthResponse?
    let onRefreshHealth: () -> Void
    let onOpenQR: () -> Void
    let onOpenSettings: () -> Void

    @State private var drives: [DriveInfo] = []
    @State private var recentSynced: [MediaItem] = []
    @State private var isEditingFolder = false

    private var totalCount: Int {
        if syncManager.totalOnPhone > 0 { return syncManager.totalOnPhone }
        return health?.phoneSync?.phoneTotal ?? 0
    }

    private var syncedCount: Int {
        if syncManager.totalOnPhone > 0 { return syncManager.alreadySyncedCount }
        return health?.phoneSync?.totalBackedUp ?? health?.counts?.currentPhone ?? 0
    }

    private var pendingCount: Int {
        if syncManager.totalOnPhone > 0 { return syncManager.pendingAssets.count }
        return health?.phoneSync?.remaining ?? 0
    }

    private var progressFraction: Double {
        guard totalCount > 0 else { return 0 }
        return min(1.0, Double(syncedCount) / Double(totalCount))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                if !config.isConfigured {
                    pairingBanner
                }

                heroSyncCard
                destinationCard

                if !syncManager.pendingAssets.isEmpty {
                    pendingQueueCard
                }

                if !recentSynced.isEmpty {
                    recentSyncedCard
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 30)
        }
        .background(Color.black.ignoresSafeArea())
        .refreshable {
            onRefreshHealth()
            await loadDrivesAndRecent()
        }
        .task {
            await loadDrivesAndRecent()
        }
    }

    private var pairingBanner: some View {
        HStack(spacing: 14) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(.indigo)
            VStack(alignment: .leading, spacing: 3) {
                Text("Pair with Windows PC")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                Text("Scan the QR code in your PC LuminaVault app—zero typing.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Button("Scan QR") {
                onOpenQR()
            }
            .font(.caption.weight(.bold))
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color.indigo)
            .foregroundStyle(.white)
            .clipShape(Capsule())
        }
        .padding(16)
        .background(Color.indigo.opacity(0.12))
        .overlay(
            RoundedRectangle(cornerRadius: 22)
                .stroke(Color.indigo.opacity(0.35), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var heroSyncCard: some View {
        VStack(spacing: 18) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(pcOnline ? Color.green : Color.red)
                            .frame(width: 8, height: 8)
                        Text(pcOnline ? (health?.hostname ?? "PC Online") : "PC Offline")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(pcOnline ? .green : .red)
                    }
                    Text("iPhone Photo & Video Sync")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(.white)
                }
                Spacer()
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    onOpenSettings()
                } label: {
                    Image(systemName: "gearshape.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.white.opacity(0.8))
                        .padding(10)
                        .background(Color.white.opacity(0.08))
                        .clipShape(Circle())
                }
            }

            // Progress Ring + Counters
            HStack(spacing: 22) {
                ZStack {
                    Circle()
                        .stroke(Color.white.opacity(0.08), lineWidth: 10)
                    Circle()
                        .trim(from: 0, to: progressFraction)
                        .stroke(
                            AngularGradient(
                                colors: [.indigo, .cyan, .mint, .indigo],
                                center: .center
                            ),
                            style: StrokeStyle(lineWidth: 10, lineCap: .round)
                        )
                        .rotationEffect(.degrees(-90))
                        .animation(.spring(response: 0.5), value: progressFraction)

                    VStack(spacing: 2) {
                        Text("\(Int(progressFraction * 100))%")
                            .font(.title2.weight(.bold).monospacedDigit())
                            .foregroundStyle(.white)
                        Text("Backed Up")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(width: 108, height: 108)

                VStack(spacing: 10) {
                    statRow(label: "On iPhone", value: totalCount > 0 ? "\(totalCount)" : "--", color: .white)
                    statRow(label: "Synced", value: "\(syncedCount)", color: .mint)
                    statRow(label: "Pending", value: "\(pendingCount)", color: pendingCount > 0 ? .orange : .mint)
                }
            }

            // Active upload / status bar
            VStack(alignment: .leading, spacing: 6) {
                Text(syncManager.statusMessage)
                    .font(.caption)
                    .foregroundStyle(syncManager.lastError != nil ? .red : .secondary)
                    .lineLimit(2)

                if syncManager.isSyncing {
                    ProgressView(value: syncManager.currentProgress)
                        .tint(.cyan)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            // Action Buttons
            HStack(spacing: 12) {
                Button {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    Task { await syncManager.scanLibraryAndDiff(autoStartSync: false) }
                } label: {
                    HStack(spacing: 6) {
                        if syncManager.isScanningLibrary {
                            ProgressView().tint(.white).scaleEffect(0.8)
                        } else {
                            Image(systemName: "magnifyingglass")
                        }
                        Text(syncManager.isScanningLibrary ? "Scanning..." : "Scan Library")
                    }
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(Color.white.opacity(0.1))
                    .foregroundStyle(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }
                .disabled(syncManager.isScanningLibrary || syncManager.isSyncing || !pcOnline)

                Button {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    if syncManager.isSyncing {
                        syncManager.stopSync()
                    } else if syncManager.pendingAssets.isEmpty {
                        Task { await syncManager.scanLibraryAndDiff(autoStartSync: true) }
                    } else {
                        syncManager.startSync()
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: syncManager.isSyncing ? "pause.fill" : "icloud.and.arrow.up.fill")
                        Text(syncManager.isSyncing ? "Pause" : (pendingCount > 0 ? "Sync (\(pendingCount))" : "Sync Now"))
                    }
                    .font(.subheadline.weight(.bold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(syncManager.isSyncing ? Color.orange : Color.indigo)
                    .foregroundStyle(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }
                .disabled(!pcOnline || syncManager.isScanningLibrary)
            }
        }
        .padding(18)
        .background(Color(white: 0.08))
        .overlay(
            RoundedRectangle(cornerRadius: 26)
                .stroke(Color.white.opacity(0.08), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 26))
    }

    private func statRow(label: String, value: String, color: Color) -> some View {
        HStack {
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Text(value)
                .font(.subheadline.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(Color.white.opacity(0.05))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var destinationCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PC BACKUP DESTINATION")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.indigo)

            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Drive")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Picker("Drive", selection: $config.targetDrive) {
                        if drives.isEmpty {
                            Text(config.targetDrive).tag(config.targetDrive)
                        } else {
                            ForEach(drives) { drv in
                                Text("\(drv.mountpoint) (\(Int(drv.freeGb ?? 0)) GB)").tag(drv.mountpoint)
                            }
                        }
                    }
                    .pickerStyle(.menu)
                    .tint(.white)
                    .onChange(of: config.targetDrive) { _, newVal in
                        Task { _ = try? await APIClient.shared.saveSyncConfig(drive: newVal, folderName: config.targetFolder) }
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white.opacity(0.05))
                .clipShape(RoundedRectangle(cornerRadius: 12))

                VStack(alignment: .leading, spacing: 4) {
                    Text("Phone Folder")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    TextField("iPhone 17 Pro Max", text: $config.targetFolder, onEditingChanged: { editing in
                        isEditingFolder = editing
                        if !editing {
                            Task { _ = try? await APIClient.shared.saveSyncConfig(drive: config.targetDrive, folderName: config.targetFolder) }
                        }
                    })
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white.opacity(0.05))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
        }
        .padding(16)
        .background(Color(white: 0.08))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var pendingQueueCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("PENDING UPLOAD (\(syncManager.pendingAssets.count))")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.orange)
                Spacer()
                Text("Oldest First • Full Quality")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            ForEach(syncManager.pendingAssets.prefix(15)) { item in
                HStack(spacing: 10) {
                    Image(systemName: item.isVideo ? "video.fill" : (item.isLivePhoto ? "livephoto" : "photo.fill"))
                        .foregroundStyle(item.isVideo ? .cyan : .indigo)
                        .frame(width: 28)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.filename)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(formatBytes(item.fileSize))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if item.isVideo && item.fileSize >= 100 * 1024 * 1024 {
                        Text("4K Chunked")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Color.orange.opacity(0.18))
                            .foregroundStyle(.orange)
                            .clipShape(Capsule())
                    }
                }
                .padding(.vertical, 4)
            }

            if syncManager.pendingAssets.count > 15 {
                Text("+ \(syncManager.pendingAssets.count - 15) more items queued")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .center)
            }
        }
        .padding(16)
        .background(Color(white: 0.08))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var recentSyncedCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("RECENTLY SYNCED ON PC")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.mint)

            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                ForEach(recentSynced) { item in
                    AuthAsyncImage(pathOrURL: item.thumbUrl)
                        .frame(height: 105)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(alignment: .topTrailing) {
                            if item.mediaType == "video" {
                                Image(systemName: "play.circle.fill")
                                    .foregroundStyle(.white)
                                    .padding(6)
                            }
                        }
                }
            }
        }
        .padding(16)
        .background(Color(white: 0.08))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private func loadDrivesAndRecent() async {
        guard config.isConfigured else { return }
        if let drvRes = try? await APIClient.shared.drives() {
            self.drives = drvRes.drives
        }
        if !isEditingFolder, let cfg = try? await APIClient.shared.getSyncConfig() {
            config.targetDrive = cfg.drive
            config.targetFolder = cfg.folderName
        }
        if let mediaRes = try? await APIClient.shared.listMedia(sourceLabel: config.targetFolder, limit: 9, offset: 0) {
            self.recentSynced = mediaRes.items
        }
    }

    private func formatBytes(_ bytes: Int64) -> String {
        let mb = Double(bytes) / (1024 * 1024)
        if mb >= 1024 {
            return String(format: "%.2f GB", mb / 1024)
        }
        return String(format: "%.1f MB", max(0.1, mb))
    }
}