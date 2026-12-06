import SwiftUI
import Photos
import UIKit

struct SyncView: View {
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared

    let pcOnline: Bool
    let health: HealthResponse?
    let onRefreshHealth: () -> Void
    let onOpenQR: () -> Void
    let onOpenSettings: () -> Void
    var onOpenLibraryView: ((String) -> Void)? = nil

    @State private var drives: [DriveInfo] = []
    @State private var recentSynced: [MediaItem] = []
    @State private var memories: [MediaItem] = []
    @State private var albums: [VirtualAlbum] = []
    @State private var pcStats: PCStorageStats? = nil

    @State private var showFullQueue = false
    @State private var showStats = false
    @State private var showDestinationSheet = false
    @State private var memoriesLightboxItem: MediaItem? = nil
    @State private var memoriesLightboxItems: [MediaItem] = []

    private var totalCount: Int {
        if syncManager.totalOnPhone > 0 { return syncManager.totalOnPhone }
        return health?.phoneSync?.phoneTotal ?? 0
    }

    private var syncedCount: Int {
        if syncManager.hasCompletedDiffThisSession {
            return syncManager.alreadySyncedCount
        }
        return health?.phoneSync?.totalBackedUp ?? health?.counts?.currentPhone ?? 0
    }

    private var pendingCount: Int {
        if syncManager.hasCompletedDiffThisSession {
            return syncManager.pendingAssets.count
        }
        return health?.phoneSync?.remaining ?? max(0, totalCount - syncedCount)
    }

    private var progressFraction: Double {
        guard totalCount > 0 else { return pcOnline ? 1.0 : 0.0 }
        return min(1.0, Double(syncedCount) / Double(totalCount))
    }

    private var primaryDrive: DriveStorageStat? {
        guard let list = pcStats?.drives, !list.isEmpty else { return nil }
        return list.first(where: { $0.mountpoint.uppercased().hasPrefix("D") }) ?? list.first
    }

    private var heroThumbPath: String? {
        recentSynced.first(where: { $0.mediaType == "photo" && ($0.thumbUrl ?? "").isEmpty == false })?.thumbUrl
            ?? memories.first?.thumbUrl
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
        VStack(spacing: 0) {
            topHeaderBar

            ScrollView(showsIndicators: false) {
                VStack(spacing: 16) {
                    if !config.isConfigured {
                        pairingBanner
                    }

                    heroBackupCard
                    storageAndProtectionRow

                    if !memories.isEmpty {
                        memoriesSection
                    }

                    albumsSection

                    if syncManager.isSyncing || !syncManager.pendingAssets.isEmpty || syncManager.failedAssetsCount > 0 {
                        compactUploadQueueCard
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 6)
                .padding(.bottom, 28)
            }
            .refreshable {
                onRefreshHealth()
                await loadDashboardData()
                await syncManager.scanLibraryAndDiff(autoStartSync: false, forceVerifyDisk: true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.lvBg.ignoresSafeArea())
        .task {
            await loadDashboardData()
            await syncManager.refreshPhoneStatsOnly()
        }
        .onChange(of: syncManager.isSyncing) { _, syncing in
            if !syncing {
                onRefreshHealth()
                Task { await loadDashboardData() }
            }
        }
        .sheet(isPresented: $showFullQueue) {
            PendingQueueSheet()
        }
        .sheet(isPresented: $showStats) {
            StatsView(pcOnline: pcOnline)
        }
        .sheet(isPresented: $showDestinationSheet) {
            BackupDestinationSheet(drives: drives, onRefreshHealth: onRefreshHealth)
        }
        .fullScreenCover(item: $memoriesLightboxItem) { item in
            let scope = memoriesLightboxItems.isEmpty ? memories : memoriesLightboxItems
            MediaLightboxView(items: scope, initialItem: item) { deletedId in
                memories.removeAll { $0.id == deletedId }
                memoriesLightboxItems.removeAll { $0.id == deletedId }
            }
        }
    }

    // MARK: - Top Header ("Lumina Sync")
    private var topHeaderBar: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Lumina Sync")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(Color.lvText)
                Text("Your memories, safely on your PC")
                    .font(.caption)
                    .foregroundStyle(Color.lvMuted)
            }

            Spacer()

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                onRefreshHealth()
            } label: {
                HStack(spacing: 6) {
                    Circle()
                        .fill(pcOnline ? Color.lvEmerald : Color.lvRose)
                        .frame(width: 7, height: 7)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(pcOnline ? "Connected" : "Offline")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvText)
                        Text(syncManager.isSyncing ? "Syncing now" : (pcOnline ? (health?.hostname ?? "PC Online") : "Wake PC"))
                            .font(.system(size: 9))
                            .foregroundStyle(Color.lvMuted)
                            .lineLimit(1)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.lvCard)
                .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                onOpenSettings()
            } label: {
                Image(systemName: "gearshape.fill")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(Color.lvText)
                    .padding(9)
                    .background(Color.lvCard)
                    .overlay(Circle().stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(Circle())
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var pairingBanner: some View {
        HStack(spacing: 14) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(Color.lvPrimary)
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
            .background(LinearGradient.lvPrimary)
            .foregroundStyle(.white)
            .clipShape(Capsule())
        }
        .padding(16)
        .background(Color.lvPrimary.opacity(0.14))
        .overlay(
            RoundedRectangle(cornerRadius: 20)
                .stroke(Color.lvPrimary.opacity(0.4), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 20))
    }

    // MARK: - Scenic Hero Backup Card
    private var heroBackupCard: some View {
        ZStack(alignment: .leading) {
            GeometryReader { geo in
                ZStack {
                    Color.lvCard
                    if UIImage(named: "HeroWallpaper") != nil {
                        Image("HeroWallpaper")
                            .resizable()
                            .scaledToFill()
                            .frame(width: geo.size.width, height: geo.size.height)
                            .clipped()
                    } else if let thumb = heroThumbPath {
                        AuthAsyncImage(pathOrURL: thumb)
                            .frame(width: geo.size.width, height: geo.size.height)
                            .opacity(0.55)
                            .clipped()
                    } else {
                        LinearGradient.lvBackup
                            .frame(width: geo.size.width, height: geo.size.height)
                            .opacity(0.28)
                    }
                    LinearGradient(
                        stops: [
                            .init(color: Color.lvCard.opacity(0.78), location: 0.0),
                            .init(color: Color.lvCard.opacity(0.52), location: 0.45),
                            .init(color: Color.lvCard.opacity(0.18), location: 1.0)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                }
            }

            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 16)
                            .fill(LinearGradient.lvBackup)
                            .frame(width: 54, height: 54)
                            .shadow(color: Color.lvPrimary.opacity(0.32), radius: 8, y: 3)
                        Image(systemName: syncManager.isSyncing ? "icloud.and.arrow.up.fill" : "checkmark.icloud.fill")
                            .font(.system(size: 24, weight: .semibold))
                            .foregroundStyle(.white)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Int(progressFraction * 100))%")
                            .font(.system(size: 30, weight: .bold).monospacedDigit())
                            .foregroundStyle(Color.lvText)
                        Text(
                            syncManager.isScanningLibrary
                                ? "Checking PC backups..."
                                : syncManager.isSyncing
                                ? "Backing up your photos..."
                                : (pendingCount > 0 ? "\(pendingCount) item(s) ready to sync" : "All photos backed up")
                        )
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Color.lvText.opacity(0.92))
                    }
                    Spacer()
                }

                GeometryReader { barGeo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.lvSurface)
                        Capsule()
                            .fill(LinearGradient.lvBackup)
                            .frame(width: max(8, barGeo.size.width * CGFloat(progressFraction)))
                            .animation(.spring(response: 0.45), value: progressFraction)
                    }
                }
                .frame(height: 8)

                Text(
                    totalCount > 0
                        ? "\(totalCount.formatted()) on iPhone • \(syncedCount.formatted()) synced • \(pendingCount.formatted()) pending"
                        : syncManager.statusMessage
                )
                .font(.caption2.weight(.medium))
                .foregroundStyle(Color.lvText.opacity(0.8))
                .lineLimit(1)

                HStack(spacing: 10) {
                    Button {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        if syncManager.isSyncing {
                            syncManager.stopSync()
                        } else if syncManager.pendingAssets.isEmpty {
                            Task {
                                await syncManager.scanLibraryAndDiff(autoStartSync: true, forceVerifyDisk: true)
                            }
                        } else {
                            syncManager.startSync()
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if syncManager.isScanningLibrary {
                                ProgressView()
                                    .scaleEffect(0.7)
                                    .tint(.white)
                            } else {
                                Image(systemName: syncManager.isSyncing ? "pause.fill" : "arrow.triangle.2.circlepath")
                            }
                            Text(
                                syncManager.isScanningLibrary
                                    ? "Checking..."
                                    : syncManager.isSyncing
                                    ? "Pause"
                                    : (pendingCount > 0 ? "Sync Now" : "Scan")
                            )
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(syncManager.isSyncing ? Color.lvCard : Color.lvPrimary)
                        .foregroundStyle(syncManager.isSyncing ? Color.lvText : .white)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: syncManager.isSyncing ? 1 : 0))
                        .clipShape(Capsule())
                    }
                    .disabled(!pcOnline || syncManager.isScanningLibrary)

                    Spacer()

                    Button {
                        showDestinationSheet = true
                    } label: {
                        HStack(spacing: 4) {
                            Text("View Details")
                            Image(systemName: "arrow.right")
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Color.lvCard.opacity(0.92))
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                }
            }
            .padding(18)
        }
        .clipShape(RoundedRectangle(cornerRadius: 24))
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.lvBorder, lineWidth: 1)
        )
    }

    // MARK: - Storage Ring + Backup Details Row
    private var storageAndProtectionRow: some View {
        let drive = primaryDrive
        let pct = drive.map { min(1.0, max(0.0, $0.usedPercent / 100.0)) } ?? 0.0
        let usedGb = drive.map { max(0, Int($0.totalGb - $0.freeGb)) } ?? 0
        let totalGb = drive.map { Int($0.totalGb) } ?? 0

        return HStack(spacing: 12) {
            Button {
                showStats = true
            } label: {
                HStack(spacing: 12) {
                    ZStack {
                        Circle()
                            .stroke(Color.lvSurface, lineWidth: 6)
                        Circle()
                            .trim(from: 0, to: pct)
                            .stroke(Color.lvPrimary, style: StrokeStyle(lineWidth: 6, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                        Text("\(Int(pct * 100))%")
                            .font(.caption2.weight(.bold).monospacedDigit())
                            .foregroundStyle(Color.lvText)
                    }
                    .frame(width: 48, height: 48)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(drive != nil ? "PC (\(drive!.mountpoint))" : "Storage")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)
                        Text(drive != nil ? "\(usedGb) of \(totalGb) GB" : "Tap for stats")
                            .font(.system(size: 10))
                            .foregroundStyle(Color.lvMuted)
                            .lineLimit(1)
                        Text("View Stats →")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Color.lvPrimary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(13)
                .frame(maxWidth: .infinity, minHeight: 84)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 20))
            }
            .buttonStyle(.plain)

            Button {
                showDestinationSheet = true
            } label: {
                HStack(spacing: 11) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12)
                            .fill(Color.lvEmerald.opacity(0.16))
                            .frame(width: 42, height: 42)
                        Image(systemName: syncManager.syncDirectlyToVault ? "lock.shield.fill" : "checkmark.shield.fill")
                            .font(.title3)
                            .foregroundStyle(syncManager.syncDirectlyToVault ? Color.lvAmber : Color.lvEmerald)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text(syncManager.syncDirectlyToVault ? "Vault Direct" : "Backup Details")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)
                        Text("\(config.targetDrive)\(config.targetFolder)")
                            .font(.system(size: 10))
                            .foregroundStyle(Color.lvMuted)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(13)
                .frame(maxWidth: .infinity, minHeight: 84)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 20))
            }
            .buttonStyle(.plain)
        }
    }

    private var memoriesByYear: [(year: String, items: [MediaItem])] {
        var dict: [String: [MediaItem]] = [:]
        for item in memories {
            let yr = (item.takenAt ?? "").count >= 4 ? String((item.takenAt ?? "").prefix(4)) : "Memories"
            dict[yr, default: []].append(item)
        }
        return dict.keys.sorted(by: >).map { (year: $0, items: dict[$0] ?? []) }
    }

    // MARK: - Memories Carousel
    private var memoriesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .foregroundStyle(Color.lvAccent)
                    Text("Memories")
                        .font(.headline.weight(.bold))
                        .foregroundStyle(Color.lvText)
                }
                Spacer()
                Button {
                    onOpenLibraryView?("memories")
                } label: {
                    HStack(spacing: 3) {
                        Text("See All")
                        Image(systemName: "chevron.right")
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.lvPrimary)
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(memoriesByYear, id: \.year) { group in
                        if let cover = group.items.first {
                            ZStack(alignment: .bottomLeading) {
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .frame(width: 170, height: 118)
                                    .overlay(AuthAsyncImage(pathOrURL: cover.thumbUrl))
                                    .clipped()

                                LinearGradient(
                                    colors: [.clear, .black.opacity(0.78)],
                                    startPoint: .center,
                                    endPoint: .bottom
                                )

                                HStack {
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("On This Day")
                                            .font(.caption2.weight(.bold))
                                            .foregroundStyle(.white)
                                        Text("\(group.year) • \(group.items.count) item\(group.items.count == 1 ? "" : "s")")
                                            .font(.system(size: 10, weight: .medium))
                                            .foregroundStyle(.white.opacity(0.85))
                                    }
                                    Spacer()
                                    Image(systemName: "photo.stack.fill")
                                        .font(.caption)
                                        .foregroundStyle(.white)
                                }
                                .padding(10)
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                            .onTapGesture {
                                memoriesLightboxItems = group.items
                                memoriesLightboxItem = cover
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: - Albums Strip
    private var albumsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "square.grid.2x2.fill")
                        .foregroundStyle(Color.lvPrimary)
                    Text("Albums")
                        .font(.headline.weight(.bold))
                        .foregroundStyle(Color.lvText)
                }
                Spacer()
                Button {
                    onOpenLibraryView?("albums")
                } label: {
                    HStack(spacing: 3) {
                        Text("See All")
                        Image(systemName: "chevron.right")
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.lvPrimary)
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    albumCard(
                        title: "All Photos",
                        count: health?.counts?.media ?? recentSynced.count,
                        icon: "photo.on.rectangle",
                        coverUrl: recentSynced.first?.thumbUrl
                    ) {
                        onOpenLibraryView?("library")
                    }

                    albumCard(
                        title: "Favorites",
                        count: health?.counts?.favorites ?? 0,
                        icon: "heart.fill",
                        coverUrl: recentSynced.dropFirst().first?.thumbUrl
                    ) {
                        onOpenLibraryView?("favorites")
                    }

                    ForEach(albums) { alb in
                        albumCard(
                            title: alb.name,
                            count: alb.itemCount,
                            icon: alb.isSmart ? "sparkles" : "folder.fill",
                            coverUrl: alb.coverUrl
                        ) {
                            onOpenLibraryView?("album:\(alb.id)")
                        }
                    }
                }
            }
        }
    }

    private func albumCard(title: String, count: Int, icon: String, coverUrl: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack(alignment: .bottomLeading) {
                Rectangle()
                    .fill(Color.lvSurface)
                    .frame(width: 112, height: 112)
                    .overlay {
                        if let cover = coverUrl, !cover.isEmpty {
                            AuthAsyncImage(pathOrURL: cover)
                        } else {
                            Image(systemName: icon)
                                .font(.title2)
                                .foregroundStyle(Color.lvPrimary)
                        }
                    }
                    .clipped()

                LinearGradient(
                    colors: [.clear, .black.opacity(0.78)],
                    startPoint: .center,
                    endPoint: .bottom
                )

                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Image(systemName: icon)
                            .font(.system(size: 9, weight: .bold))
                        Text(title)
                            .font(.caption2.weight(.bold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(.white)
                    Text("\(count)")
                        .font(.system(size: 10))
                        .foregroundStyle(.white.opacity(0.8))
                }
                .padding(9)
            }
            .clipShape(RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvBorder.opacity(0.6), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Compact Upload Queue Card
    private var compactUploadQueueCard: some View {
        let activeItem: PendingSyncAsset? = {
            if syncManager.isSyncing, !syncManager.currentAssetId.isEmpty,
               let match = syncManager.pendingAssets.first(where: { $0.id == syncManager.currentAssetId }) {
                return match
            }
            return syncManager.pendingAssets.first
        }()
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.up.circle.fill")
                        .foregroundStyle(Color.lvPrimary)
                    Text("Upload Queue")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvText)
                }
                Spacer()
                Button {
                    showFullQueue = true
                } label: {
                    HStack(spacing: 3) {
                        Text("View All (\(syncManager.pendingAssets.count))")
                        Image(systemName: "arrow.right")
                    }
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvPrimary)
                }
            }

            if let item = activeItem {
                HStack(spacing: 12) {
                    AssetThumbView(asset: item.asset)
                        .id(item.id)
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                    VStack(alignment: .leading, spacing: 4) {
                        Text(syncManager.isSyncing && !syncManager.currentFilename.isEmpty ? syncManager.currentFilename : item.filename)
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)

                        if syncManager.isSyncing {
                            let pct = Int(syncManager.currentProgress * 100)
                            Text("Uploading... \(pct)% • \(ByteFormat.string(syncManager.currentBytesSent)) / \(ByteFormat.string(syncManager.currentTotalBytes))")
                                .font(.system(size: 10).monospacedDigit())
                                .foregroundStyle(Color.lvMuted)
                            ProgressView(value: syncManager.currentProgress)
                                .tint(Color.lvPrimary)
                        } else {
                            Text("\(syncManager.pendingAssets.count) queued • \(ByteFormat.string(syncManager.pendingBytes))\(speedAndEtaText != nil ? " • \(speedAndEtaText!)" : "")")
                                .font(.system(size: 10))
                                .foregroundStyle(Color.lvMuted)
                        }
                    }

                    Button {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        if syncManager.isSyncing {
                            syncManager.stopSync()
                        } else {
                            syncManager.startSync()
                        }
                    } label: {
                        Image(systemName: syncManager.isSyncing ? "pause.fill" : "play.fill")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvText)
                            .padding(10)
                            .background(Color.lvSurface)
                            .clipShape(Circle())
                    }
                }
            }

            if !syncManager.isSyncing && syncManager.failedAssetsCount > 0 {
                Button {
                    syncManager.retryFailed()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.clockwise")
                        Text("Retry \(syncManager.failedAssetsCount) Failed Item(s)")
                    }
                    .font(.caption2.weight(.bold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(Color.lvRose.opacity(0.15))
                    .foregroundStyle(Color.lvRose)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
            }
        }
        .padding(15)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 20))
    }

    private func loadDashboardData() async {
        guard config.isConfigured else { return }
        if let drvRes = try? await APIClient.shared.drives() {
            self.drives = drvRes.drives
        }
        if let cfg = try? await APIClient.shared.getSyncConfig() {
            config.targetDrive = cfg.drive
            config.targetFolder = cfg.folderName
        }
        if let mediaRes = try? await APIClient.shared.listMedia(sourceLabel: config.targetFolder, limit: 9, offset: 0) {
            self.recentSynced = mediaRes.items
        }
        if let memRes = try? await APIClient.shared.listMemories(limit: 100) {
            self.memories = memRes.items
        }
        if let albRes = try? await APIClient.shared.listAlbums() {
            self.albums = albRes.albums
        }
        if pcOnline, let statsRes = try? await APIClient.shared.getStats() {
            self.pcStats = statsRes.pc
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

// MARK: - Backup Destination & Vault Direct Sheet
private struct BackupDestinationSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared
    let drives: [DriveInfo]
    let onRefreshHealth: () -> Void

    @State private var showResetConfirm = false

    private var folderValidationError: String? {
        let trimmed = config.targetFolder.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "Folder name cannot be empty." }
        if trimmed.count > 64 { return "Folder name must be 64 characters or less." }
        let illegal = CharacterSet(charactersIn: "<>:\"/\\|?*").union(.controlCharacters)
        if trimmed.rangeOfCharacter(from: illegal) != nil {
            return "Cannot contain < > : \" / \\ | ? * characters."
        }
        if trimmed.hasSuffix(".") { return "Folder name cannot end with a period." }
        let reserved: Set<String> = [
            "CON", "PRN", "AUX", "NUL",
            "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
            "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
        ]
        if reserved.contains(trimmed.uppercased()) {
            return "\"\(trimmed)\" is a reserved Windows folder name."
        }
        return nil
    }

    private var backupProgress: Double {
        guard syncManager.totalOnPhone > 0 else { return 0 }
        return min(1.0, max(0.0, Double(syncManager.alreadySyncedCount) / Double(syncManager.totalOnPhone)))
    }

    private var backupPct: Int {
        Int((backupProgress * 100).rounded())
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(spacing: 16) {
                    // Backup Overview Card
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Label("BACKUP OVERVIEW", systemImage: "icloud.and.arrow.up.fill")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(Color.lvPrimary)
                            Spacer()
                            let allDone = syncManager.totalOnPhone > 0 && syncManager.pendingAssets.isEmpty
                            Text(syncManager.isSyncing ? "Syncing \(backupPct)%" : allDone ? "Up to Date" : "Ready")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(
                                    syncManager.isSyncing
                                        ? Color.lvPrimary.opacity(0.16)
                                        : allDone ? Color.lvEmerald.opacity(0.16) : Color.lvCyan.opacity(0.16)
                                )
                                .foregroundStyle(
                                    syncManager.isSyncing
                                        ? Color.lvPrimary
                                        : allDone ? Color.lvEmerald : Color.lvCyan
                                )
                                .clipShape(Capsule())
                        }

                        if syncManager.totalOnPhone > 0 {
                            VStack(alignment: .leading, spacing: 6) {
                                GeometryReader { geo in
                                    ZStack(alignment: .leading) {
                                        Capsule().fill(Color.lvSurface)
                                        Capsule()
                                            .fill(LinearGradient.lvBackup)
                                            .frame(width: max(backupProgress > 0 ? 8 : 0, geo.size.width * CGFloat(backupProgress)))
                                    }
                                }
                                .frame(height: 8)

                                HStack {
                                    Text("\(backupPct)% backed up")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                    Spacer()
                                    Text(syncManager.statusMessage)
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                        .lineLimit(1)
                                }
                            }
                        }

                        HStack(spacing: 10) {
                            detailMetricTile(
                                title: "On iPhone",
                                value: "\(syncManager.totalOnPhone)",
                                subtitle: ByteFormat.string(syncManager.phoneTotalBytes),
                                color: Color.lvText
                            )
                            detailMetricTile(
                                title: "Backed Up",
                                value: "\(syncManager.alreadySyncedCount)",
                                subtitle: syncManager.uploadedThisSession > 0 ? "+\(syncManager.uploadedThisSession) now" : "Verified",
                                color: Color.lvEmerald
                            )
                            detailMetricTile(
                                title: "Pending",
                                value: "\(syncManager.pendingAssets.count)",
                                subtitle: syncManager.pendingBytes > 0 ? ByteFormat.string(syncManager.pendingBytes) : "0 B",
                                color: syncManager.pendingAssets.isEmpty ? Color.lvMuted : Color.lvAmber
                            )
                        }

                        if syncManager.isSyncing && !syncManager.currentFilename.isEmpty {
                            HStack(spacing: 8) {
                                ProgressView()
                                    .scaleEffect(0.75)
                                Text("Uploading \(syncManager.currentFilename)")
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                Spacer()
                                if syncManager.uploadSpeedBytesPerSec > 0 {
                                    Text("\(ByteFormat.string(Int64(syncManager.uploadSpeedBytesPerSec)))/s")
                                        .font(.caption2.weight(.semibold).monospacedDigit())
                                        .foregroundStyle(Color.lvCyan)
                                }
                            }
                            .padding(10)
                            .background(Color.lvSurface)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }

                        if let err = syncManager.lastError, !err.isEmpty {
                            Label(err, systemImage: "exclamationmark.triangle.fill")
                                .font(.caption)
                                .foregroundStyle(Color.lvRose)
                        }
                    }
                    .padding(16)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 22))

                    // Media & Connection Details Card
                    VStack(alignment: .leading, spacing: 12) {
                        Label("DEVICE & LIBRARY DETAILS", systemImage: "iphone.gen3")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvAccent)

                        VStack(spacing: 10) {
                            detailInfoRow(
                                label: "Photos & Videos",
                                value: "\(syncManager.phonePhotosCount) photos • \(syncManager.phoneVideosCount) videos"
                            )
                            if syncManager.phoneLivePhotosCount > 0 {
                                Divider().overlay(Color.lvBorder)
                                detailInfoRow(
                                    label: "Live Photos",
                                    value: "\(syncManager.phoneLivePhotosCount) paired clips"
                                )
                            }
                            Divider().overlay(Color.lvBorder)
                            detailInfoRow(label: "Device Name", value: config.deviceName)
                            Divider().overlay(Color.lvBorder)
                            detailInfoRow(
                                label: "Network",
                                value: syncManager.isOnWiFi ? "Wi-Fi Connected" : "Cellular Data",
                                valueColor: syncManager.isOnWiFi ? Color.lvEmerald : Color.lvAmber
                            )
                            Divider().overlay(Color.lvBorder)
                            detailInfoRow(label: "PC Endpoint", value: config.pcBaseURL)
                        }
                    }
                    .padding(16)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 22))

                    // PC Destination Card
                    VStack(alignment: .leading, spacing: 12) {
                        Label("PC DESTINATION", systemImage: "externaldrive.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvCyan)

                        if !drives.isEmpty {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(drives) { drv in
                                        let active = config.targetDrive.uppercased() == drv.mountpoint.uppercased()
                                        Button {
                                            config.targetDrive = drv.mountpoint
                                        } label: {
                                            VStack(alignment: .leading, spacing: 3) {
                                                Text("Drive \(drv.mountpoint)")
                                                    .font(.caption.weight(.bold))
                                                Text("\(String(format: "%.0f", drv.freeGb ?? 0)) GB free")
                                                    .font(.caption2)
                                                    .opacity(0.85)
                                            }
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 9)
                                            .background(active ? Color.lvPrimary.opacity(0.16) : Color.lvSurface)
                                            .foregroundStyle(active ? Color.lvPrimary : Color.lvText)
                                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(active ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                                            .clipShape(RoundedRectangle(cornerRadius: 14))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("Phone Folder Name")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.lvMuted)
                            TextField(config.deviceName, text: $config.targetFolder)
                                .font(.subheadline)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 10)
                                .background(Color.lvSurface)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                        }

                        let cleanFolder = config.targetFolder.trimmingCharacters(in: .whitespacesAndNewlines)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Backup Path")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(Color.lvMuted)
                            Text("\(config.targetDrive.trimmingCharacters(in: CharacterSet(charactersIn: "\\")))\\LuminaVaultBackups\\\(cleanFolder.isEmpty ? config.deviceName : cleanFolder)")
                                .font(.caption.monospaced())
                                .foregroundStyle(Color.lvText)
                                .lineLimit(2)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(Color.lvSurface)
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                        if let err = folderValidationError {
                            Label(err, systemImage: "exclamationmark.triangle.fill")
                                .font(.caption)
                                .foregroundStyle(Color.lvRose)
                        }
                    }
                    .padding(16)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 22))

                    // Privacy & Sync Card
                    VStack(alignment: .leading, spacing: 12) {
                        Label("PRIVACY & PREFERENCES", systemImage: "lock.shield.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvAmber)

                        Toggle(isOn: $syncManager.syncDirectlyToVault) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Upload Directly to Private Vault")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("New uploads bypass public gallery & hide on PC disk")
                                    .font(.caption)
                                    .foregroundStyle(Color.lvMuted)
                            }
                        }
                        .tint(Color.lvAmber)

                        Divider().overlay(Color.lvBorder)

                        Toggle(isOn: $config.wifiOnlySync) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Sync on Wi-Fi Only")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("Pause automatic uploads over cellular")
                                    .font(.caption)
                                    .foregroundStyle(Color.lvMuted)
                            }
                        }
                        .tint(Color.lvPrimary)
                    }
                    .padding(16)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 22))

                    // Verify & Recovery Card
                    VStack(alignment: .leading, spacing: 10) {
                        Label("VERIFY & RECOVERY", systemImage: "checkmark.shield.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvEmerald)

                        Button {
                            dismiss()
                            Task {
                                await syncManager.verifyPCBackupsAndResync(autoStartSync: true)
                                onRefreshHealth()
                            }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "checkmark.shield.fill")
                                Text("Verify PC Backups on Disk & Re-Sync")
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption)
                            }
                            .padding(12)
                            .background(Color.lvPrimary.opacity(0.14))
                            .foregroundStyle(Color.lvPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }

                        Button {
                            showResetConfirm = true
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "arrow.counterclockwise.circle.fill")
                                Text("Reset Sync & Re-Backup Everything")
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption)
                            }
                            .padding(12)
                            .background(Color.lvRose.opacity(0.14))
                            .foregroundStyle(Color.lvRose)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                    .padding(16)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 22))
                }
                .padding(16)
            }
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Backup Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        if folderValidationError == nil {
                            let clean = config.targetFolder.trimmingCharacters(in: .whitespacesAndNewlines)
                            config.targetFolder = clean
                            Task {
                                _ = try? await APIClient.shared.saveSyncConfig(drive: config.targetDrive, folderName: clean)
                            }
                        }
                        dismiss()
                    }
                    .fontWeight(.bold)
                }
            }
            .confirmationDialog(
                "Reset sync history and verify every photo & video against your PC disk?",
                isPresented: $showResetConfirm,
                titleVisibility: .visible
            ) {
                Button("Verify Disk & Re-Backup Missing Files", role: .destructive) {
                    dismiss()
                    Task {
                        await syncManager.resetPCAndForceFullRebackup(autoStartSync: true)
                        onRefreshHealth()
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    private func detailMetricTile(title: String, value: String, subtitle: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(value)
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.lvText)
            Text(subtitle)
                .font(.caption2)
                .foregroundStyle(Color.lvMuted)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(11)
        .background(Color.lvSurface)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    private func detailInfoRow(label: String, value: String, valueColor: Color = Color.lvText) -> some View {
        HStack(spacing: 12) {
            Text(label)
                .font(.caption.weight(.medium))
                .foregroundStyle(Color.lvMuted)
            Spacer()
            Text(value)
                .font(.caption.weight(.semibold))
                .foregroundStyle(valueColor)
                .lineLimit(1)
                .truncationMode(.middle)
        }
    }
}

// MARK: - Full Pending Queue Sheet
struct PendingQueueSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var syncManager = PhotoSyncManager.shared
    @State private var searchText = ""
    @State private var filterKind = "all"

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
                                        .foregroundStyle(Color.lvPrimary)
                                    Text("• \(ByteFormat.string(item.fileSize))")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                    if !item.albums.isEmpty {
                                        Text("• \(item.albums.first!)")
                                            .font(.caption2)
                                            .foregroundStyle(Color.lvAccent)
                                    }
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
                                    .background(Color.lvPrimary.opacity(0.2))
                                    .foregroundStyle(Color.lvPrimary)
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
                                        .background(Color.lvPrimary)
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
                                .tint(Color.lvPrimary)
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
            .padding(.top, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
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
            image = nil
            image = await PhotoSyncManager.shared.loadThumbnail(for: asset)
        }
    }
}