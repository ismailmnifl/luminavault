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
    @State private var showFullQueue = false
    @State private var showSpaceCleanup = false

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

    private var speedAndEtaText: String? {
        guard syncManager.isSyncing, syncManager.uploadSpeedBytesPerSec > 1024 else { return nil }
        let speedStr = "\(ByteFormat.string(Int64(syncManager.uploadSpeedBytesPerSec)))/s"
        if let eta = syncManager.estimatedSecondsRemaining, eta > 0 {
            return "\(speedStr) • \(formatETA(eta))"
        }
        return speedStr
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if !config.isConfigured {
                    pairingBanner
                }

                heroSyncCard
                destinationCard

                if pcOnline {
                    freeUpSpaceCard
                }

                if !syncManager.pendingAssets.isEmpty {
                    pendingQueueCard
                }

                if !recentSynced.isEmpty {
                    recentSyncedCard
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 30)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Color.lvBg.ignoresSafeArea())
        .refreshable {
            onRefreshHealth()
            await loadDrivesAndRecent()
        }
        .task {
            await loadDrivesAndRecent()
        }
        .onChange(of: syncManager.isSyncing) { _, syncing in
            if !syncing {
                onRefreshHealth()
                Task { await loadDrivesAndRecent() }
            }
        }
        .sheet(isPresented: $showFullQueue) {
            PendingQueueSheet()
        }
        .sheet(isPresented: $showSpaceCleanup) {
            SpaceCleanupSheet()
        }
    }

    private var pairingBanner: some View {
        HStack(spacing: 14) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(Color.lvIndigo)
            VStack(alignment: .leading, spacing: 3) {
                Text("Pair with Windows PC")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.lvText)
                Text("Scan the QR code in your PC LuminaVault app—zero typing.")
                    .font(.caption)
                    .foregroundStyle(Color.lvMuted)
            }
            Spacer()
            Button("Scan QR") {
                onOpenQR()
            }
            .font(.caption.weight(.bold))
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color.lvIndigo)
            .foregroundStyle(.white)
            .clipShape(Capsule())
        }
        .padding(16)
        .background(Color.lvIndigo.opacity(0.14))
        .overlay(
            RoundedRectangle(cornerRadius: 22)
                .stroke(Color.lvIndigo.opacity(0.4), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var heroSyncCard: some View {
        VStack(spacing: 18) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(pcOnline ? Color.lvEmerald : Color.lvRose)
                            .frame(width: 8, height: 8)
                        Text(pcOnline ? (health?.hostname ?? "PC Online") : "PC Offline")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(pcOnline ? Color.lvEmerald : Color.lvRose)
                    }
                    Text("iPhone Photo & Video Sync")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.lvText)
                }
                Spacer()
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    onOpenSettings()
                } label: {
                    Image(systemName: "gearshape.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(Color.lvText)
                        .padding(10)
                        .background(Color.lvSurface)
                        .overlay(Circle().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Circle())
                }
            }

            HStack(spacing: 20) {
                ZStack {
                    Circle()
                        .stroke(Color.lvSurface, lineWidth: 10)
                    Circle()
                        .trim(from: 0, to: progressFraction)
                        .stroke(
                            AngularGradient(
                                colors: [Color.lvIndigo, Color.lvCyan, Color.lvEmerald, Color.lvIndigo],
                                center: .center
                            ),
                            style: StrokeStyle(lineWidth: 10, lineCap: .round)
                        )
                        .rotationEffect(.degrees(-90))
                        .animation(.spring(response: 0.5), value: progressFraction)

                    VStack(spacing: 2) {
                        Text("\(Int(progressFraction * 100))%")
                            .font(.title2.weight(.bold).monospacedDigit())
                            .foregroundStyle(Color.lvText)
                        Text("Backed Up")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                }
                .frame(width: 106, height: 106)

                VStack(spacing: 8) {
                    statRow(label: "On iPhone", value: totalCount > 0 ? "\(totalCount)" : "--", color: Color.lvText)
                    statRow(label: "Synced", value: "\(syncedCount)", color: Color.lvEmerald)
                    statRow(label: "Pending", value: "\(pendingCount)", color: pendingCount > 0 ? Color.lvAmber : Color.lvEmerald)
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(syncManager.statusMessage)
                        .font(.caption)
                        .foregroundStyle(syncManager.lastError != nil ? Color.lvRose : Color.lvMuted)
                        .lineLimit(2)
                    Spacer()
                    if syncManager.isSyncing && syncManager.currentTotalBytes > 0 {
                        Text("\(ByteFormat.string(syncManager.currentBytesSent)) / \(ByteFormat.string(syncManager.currentTotalBytes))")
                            .font(.caption2.weight(.semibold).monospacedDigit())
                            .foregroundStyle(Color.lvCyan)
                    }
                }

                if let speedEta = speedAndEtaText {
                    Text(speedEta)
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Color.lvIndigo)
                }

                if syncManager.isSyncing {
                    ProgressView(value: syncManager.currentProgress)
                        .tint(Color.lvCyan)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            HStack(spacing: 12) {
                Button {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    Task { await syncManager.scanLibraryAndDiff(autoStartSync: false) }
                } label: {
                    HStack(spacing: 6) {
                        if syncManager.isScanningLibrary {
                            ProgressView().tint(Color.lvText).scaleEffect(0.8)
                        } else {
                            Image(systemName: "magnifyingglass")
                        }
                        Text(syncManager.isScanningLibrary ? "Scanning..." : "Scan Library")
                    }
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(Color.lvSurface)
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                    .foregroundStyle(Color.lvText)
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
                    .background(syncManager.isSyncing ? Color.lvAmber : Color.lvIndigo)
                    .foregroundStyle(syncManager.isSyncing ? .black : .white)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }
                .disabled(!pcOnline || syncManager.isScanningLibrary)
            }

            if !syncManager.isSyncing && syncManager.failedAssetsCount > 0 {
                Button {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    syncManager.retryFailed()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.clockwise")
                        Text("Retry \(syncManager.failedAssetsCount) Failed Item(s)")
                    }
                    .font(.caption.weight(.bold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(Color.lvRose.opacity(0.15))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvRose.opacity(0.4), lineWidth: 1))
                    .foregroundStyle(Color.lvRose)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .disabled(!pcOnline)
            }
        }
        .padding(18)
        .background(Color.lvCard)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.lvBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 24))
    }

    private func statRow(label: String, value: String, color: Color) -> some View {
        HStack {
            Text(label)
                .font(.caption)
                .foregroundStyle(Color.lvMuted)
            Spacer()
            Text(value)
                .font(.subheadline.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(Color.lvSurface)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var destinationCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PC BACKUP DESTINATION")
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color.lvIndigo)

            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Drive")
                        .font(.caption2)
                        .foregroundStyle(Color.lvMuted)
                    Picker("Drive", selection: $config.targetDrive) {
                        if drives.isEmpty {
                            Text(config.targetDrive).tag(config.targetDrive)
                        } else {
                            ForEach(drives) { drv in
                                Text("\(drv.mountpoint) (\(Int(drv.freeGb ?? 0)) GB)").tag(drv.mountpoint)
                            }
                        }
                    }
                    .labelsHidden()
                    .pickerStyle(.menu)
                    .tint(Color.lvText)
                    .lineLimit(1)
                    .onChange(of: config.targetDrive) { _, newVal in
                        Task { _ = try? await APIClient.shared.saveSyncConfig(drive: newVal, folderName: config.targetFolder) }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, minHeight: 70, maxHeight: 70, alignment: .leading)
                .background(Color.lvSurface)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))

                VStack(alignment: .leading, spacing: 6) {
                    Text("Phone Folder")
                        .font(.caption2)
                        .foregroundStyle(Color.lvMuted)
                    TextField("iPhone 17 Pro Max", text: $config.targetFolder, onEditingChanged: { editing in
                        isEditingFolder = editing
                        if !editing {
                            Task { _ = try? await APIClient.shared.saveSyncConfig(drive: config.targetDrive, folderName: config.targetFolder) }
                        }
                    })
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.lvText)
                    .submitLabel(.done)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, minHeight: 70, maxHeight: 70, alignment: .leading)
                .background(Color.lvSurface)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }

            Toggle(isOn: $syncManager.syncDirectlyToVault) {
                HStack(spacing: 8) {
                    Image(systemName: "lock.shield.fill")
                        .foregroundStyle(syncManager.syncDirectlyToVault ? Color.lvAmber : Color.lvMuted)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Upload Directly to Private Vault")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Text(syncManager.syncDirectlyToVault
                             ? "New uploads bypass public gallery & hide on PC disk"
                             : "Uploads go to your normal PC Library")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                }
            }
            .tint(Color.lvAmber)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color.lvSurface)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(syncManager.syncDirectlyToVault ? Color.lvAmber.opacity(0.45) : Color.lvBorder, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var freeUpSpaceCard: some View {
        HStack(spacing: 14) {
            Image(systemName: "internaldrive.fill")
                .font(.system(size: 24))
                .foregroundStyle(Color.lvEmerald)
                .padding(12)
                .background(Color.lvEmerald.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 14))

            VStack(alignment: .leading, spacing: 3) {
                Text("Free Up iPhone Space")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.lvText)
                Text("Hash-verified cleanup of photos & 4K videos already safe on your PC.")
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
            }

            Spacer()

            Button("Clean") {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                showSpaceCleanup = true
            }
            .font(.caption.weight(.bold))
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color.lvEmerald)
            .foregroundStyle(.white)
            .clipShape(Capsule())
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvEmerald.opacity(0.3), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var pendingQueueCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("PENDING UPLOAD (\(syncManager.pendingAssets.count))")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvAmber)
                Spacer()
                Button {
                    showFullQueue = true
                } label: {
                    HStack(spacing: 4) {
                        Text("View All & Prioritize")
                        Image(systemName: "chevron.right")
                    }
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvIndigo)
                }
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(Array(syncManager.pendingAssets.prefix(12).enumerated()), id: \.element.id) { idx, item in
                    let isFailed = syncManager.failedIds.contains(item.id)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            AssetThumbView(asset: item.asset)
                                .frame(width: 44, height: 44)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .overlay(alignment: .bottomTrailing) {
                                    Image(systemName: item.isVideo ? "video.fill" : (item.isLivePhoto ? "livephoto" : "photo.fill"))
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(.white)
                                        .padding(3)
                                        .background(Color.black.opacity(0.65))
                                        .clipShape(Circle())
                                        .padding(2)
                                }

                            Spacer()

                            if isFailed {
                                Text("Failed")
                                    .font(.system(size: 10, weight: .bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(Color.lvRose.opacity(0.2))
                                    .foregroundStyle(Color.lvRose)
                                    .clipShape(Capsule())
                            } else if idx == 0 {
                                Text("Next")
                                    .font(.system(size: 10, weight: .bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(Color.lvIndigo.opacity(0.2))
                                    .foregroundStyle(Color.lvIndigo)
                                    .clipShape(Capsule())
                            } else {
                                Button {
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                    withAnimation(.spring(response: 0.3)) {
                                        syncManager.prioritizeAsset(id: item.id)
                                    }
                                } label: {
                                    HStack(spacing: 3) {
                                        Image(systemName: "arrow.up.to.line")
                                        Text("First")
                                    }
                                    .font(.system(size: 10, weight: .bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(Color.lvCard)
                                    .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                    .foregroundStyle(Color.lvText)
                                    .clipShape(Capsule())
                                }
                            }
                        }

                        Text(item.filename)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)

                        HStack(spacing: 4) {
                            Text(ByteFormat.string(item.fileSize))
                                .font(.caption2)
                                .foregroundStyle(Color.lvMuted)
                            if item.isVideo && item.fileSize >= 100 * 1024 * 1024 {
                                Text("• 4K")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(Color.lvAmber)
                            }
                        }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.lvSurface)
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(isFailed ? Color.lvRose.opacity(0.45) : Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }
            }

            if syncManager.pendingAssets.count > 12 {
                Button {
                    showFullQueue = true
                } label: {
                    Text("View all \(syncManager.pendingAssets.count) queued items & set priority →")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvIndigo)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(Color.lvIndigo.opacity(0.1))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var recentSyncedCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("RECENTLY SYNCED ON PC")
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color.lvEmerald)

            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                ForEach(recentSynced) { item in
                    Rectangle()
                        .fill(Color.lvSurface)
                        .aspectRatio(1, contentMode: .fit)
                        .overlay(
                            AuthAsyncImage(pathOrURL: item.thumbUrl)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(alignment: .topTrailing) {
                            if item.mediaType == "video" {
                                Image(systemName: "play.circle.fill")
                                    .foregroundStyle(.white)
                                    .shadow(radius: 3)
                                    .padding(6)
                            }
                        }
                }
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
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

    private func formatETA(_ sec: TimeInterval) -> String {
        let total = Int(sec.rounded())
        if total < 60 { return "~\(total)s left" }
        let m = total / 60
        if m < 60 { return "~\(m)m left" }
        let h = m / 60
        let remM = m % 60
        return "~\(h)h \(remM)m left"
    }
}

// MARK: - Hash-Verified Space Cleanup Sheet
struct SpaceCleanupSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var syncManager = PhotoSyncManager.shared

    @State private var selectedIds: Set<String> = []
    @State private var showConfirmDelete = false

    private var selectedBytes: Int64 {
        syncManager.verifiedCleanupAssets
            .filter { selectedIds.contains($0.id) }
            .reduce(0) { $0 + $1.fileSize }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(syncManager.cleanupStatusText.isEmpty ? "Checking backed-up items..." : syncManager.cleanupStatusText)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Text("Every selected file is SHA-256 hash-verified on your PC disk before deletion.")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                    Spacer()
                }
                .padding(.horizontal, 16)

                if !syncManager.verifiedCleanupAssets.isEmpty {
                    HStack(spacing: 8) {
                        Button(selectedIds.count == syncManager.verifiedCleanupAssets.count ? "Deselect All" : "Select All") {
                            if selectedIds.count == syncManager.verifiedCleanupAssets.count {
                                selectedIds.removeAll()
                            } else {
                                selectedIds = Set(syncManager.verifiedCleanupAssets.map { $0.id })
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.lvSurface)
                        .clipShape(Capsule())

                        Button("Select 4K Videos") {
                            selectedIds = Set(syncManager.verifiedCleanupAssets.filter { $0.isVideo }.map { $0.id })
                        }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.lvSurface)
                        .clipShape(Capsule())

                        Spacer()
                    }
                    .padding(.horizontal, 16)
                }

                if syncManager.isScanningCleanup {
                    Spacer()
                    ProgressView("Verifying backups...")
                    Spacer()
                } else if syncManager.verifiedCleanupAssets.isEmpty {
                    Spacer()
                    VStack(spacing: 10) {
                        Image(systemName: "checkmark.shield.fill")
                            .font(.system(size: 40))
                            .foregroundStyle(Color.lvEmerald)
                        Text("Nothing to clean up")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                    }
                    Spacer()
                } else {
                    List {
                        ForEach(syncManager.verifiedCleanupAssets) { item in
                            let checked = selectedIds.contains(item.id)
                            HStack(spacing: 12) {
                                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                                    .font(.title3)
                                    .foregroundStyle(checked ? Color.lvEmerald : Color.lvMuted)

                                AssetThumbView(asset: item.asset)
                                    .frame(width: 48, height: 48)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))

                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.filename)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                        .lineLimit(1)
                                    Text("\(item.isVideo ? "Video" : "Photo") • \(ByteFormat.string(item.fileSize))")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                }

                                Spacer()

                                Text("Verified")
                                    .font(.system(size: 10, weight: .bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(Color.lvEmerald.opacity(0.15))
                                    .foregroundStyle(Color.lvEmerald)
                                    .clipShape(Capsule())
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                            }
                            .listRowBackground(Color.lvCard)
                        }
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                }

                if !selectedIds.isEmpty {
                    Button(role: .destructive) {
                        showConfirmDelete = true
                    } label: {
                        HStack {
                            if syncManager.isDeletingCleanup {
                                ProgressView().tint(.white)
                            } else {
                                Image(systemName: "trash.fill")
                            }
                            Text(syncManager.isDeletingCleanup
                                 ? "Verifying & Deleting..."
                                 : "Delete \(selectedIds.count) from iPhone (\(ByteFormat.string(selectedBytes)))")
                        }
                        .font(.subheadline.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color.lvRose)
                        .foregroundStyle(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                    .disabled(syncManager.isDeletingCleanup)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 10)
                }
            }
            .padding(.top, 8)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Free Up iPhone Space")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .confirmationDialog(
                "Remove \(selectedIds.count) verified item(s) from iPhone Photos?",
                isPresented: $showConfirmDelete,
                titleVisibility: .visible
            ) {
                Button("Delete from iPhone (Keep on PC)", role: .destructive) {
                    Task {
                        _ = await syncManager.deleteVerifiedAssetsFromiPhone(ids: selectedIds)
                        selectedIds.removeAll()
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                await syncManager.scanForVerifiedSpaceCleanup()
            }
        }
    }
}

// MARK: - Full Pending Queue Sheet (Thumbnails + Swipe-to-Prioritize)
struct PendingQueueSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var syncManager = PhotoSyncManager.shared
    @State private var searchText = ""
    @State private var filterKind = "all" // "all" | "video" | "photo"

    private var filteredAssets: [PendingSyncAsset] {
        syncManager.pendingAssets.filter { item in
            let matchesKind: Bool = {
                switch filterKind {
                case "video": return item.isVideo
                case "photo": return !item.isVideo
                default: return true
                }
            }()
            let matchesSearch = searchText.trimmingCharacters(in: .whitespaces).isEmpty
                || item.filename.localizedCaseInsensitiveContains(searchText)
            return matchesKind && matchesSearch
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 10) {
                Picker("Filter", selection: $filterKind) {
                    Text("All (\(syncManager.pendingAssets.count))").tag("all")
                    Text("Photos").tag("photo")
                    Text("Videos").tag("video")
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)

                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Color.lvMuted)
                    TextField("Search queued files...", text: $searchText)
                        .font(.subheadline)
                        .foregroundStyle(Color.lvText)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal, 16)

                List {
                    ForEach(filteredAssets) { item in
                        let isFirst = syncManager.pendingAssets.first?.id == item.id
                        let isFailed = syncManager.failedIds.contains(item.id)
                        HStack(spacing: 12) {
                            AssetThumbView(asset: item.asset)
                                .frame(width: 52, height: 52)
                                .clipShape(RoundedRectangle(cornerRadius: 10))

                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.filename)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                HStack(spacing: 6) {
                                    Text(item.isVideo ? "Video" : (item.isLivePhoto ? "Live Photo" : "Photo"))
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvIndigo)
                                    Text("• \(ByteFormat.string(item.fileSize))")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                    if isFailed {
                                        Text("• Failed")
                                            .font(.caption2.weight(.bold))
                                            .foregroundStyle(Color.lvRose)
                                    }
                                }
                            }

                            Spacer()

                            if isFirst {
                                Text("Next")
                                    .font(.caption2.weight(.bold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(Color.lvIndigo.opacity(0.2))
                                    .foregroundStyle(Color.lvIndigo)
                                    .clipShape(Capsule())
                            } else {
                                Button {
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                    withAnimation {
                                        syncManager.prioritizeAsset(id: item.id)
                                    }
                                } label: {
                                    Label("Prioritize", systemImage: "arrow.up.to.line")
                                        .font(.caption2.weight(.bold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(Color.lvIndigo)
                                        .foregroundStyle(.white)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .listRowBackground(Color.lvCard)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            if !isFirst {
                                Button {
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                    withAnimation {
                                        syncManager.prioritizeAsset(id: item.id)
                                    }
                                } label: {
                                    Label("First", systemImage: "arrow.up.to.line")
                                }
                                .tint(Color.lvIndigo)
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
            .padding(.top, 8)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Upload Queue")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
        }
    }
}

// MARK: - PHAsset Thumbnail View
struct AssetThumbView: View {
    let asset: PHAsset
    @State private var image: UIImage? = nil

    var body: some View {
        ZStack {
            Color.lvSurface
            if let img = image {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFill()
            } else {
                Image(systemName: asset.mediaType == .video ? "video.fill" : "photo")
                    .font(.caption)
                    .foregroundStyle(Color.lvMuted)
            }
        }
        .clipped()
        .task(id: asset.localIdentifier) {
            if image == nil {
                image = await PhotoSyncManager.shared.loadThumbnail(for: asset)
            }
        }
    }
}