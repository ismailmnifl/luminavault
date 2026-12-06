import SwiftUI

struct StatsView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var syncManager = PhotoSyncManager.shared
    @ObservedObject private var config = AppConfig.shared

    let pcOnline: Bool

    @State private var pcStats: PCStorageStats? = nil
    @State private var isLoadingPC = false

    private var phoneUsedOtherBytes: Int64 {
        let total = syncManager.deviceTotalCapacityBytes
        let free = syncManager.deviceFreeBytes
        let media = syncManager.phoneTotalBytes
        return max(0, total - free - media)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    phoneStorageCard
                    phoneMediaBreakdownCard

                    if pcOnline {
                        if isLoadingPC && pcStats == nil {
                            HStack(spacing: 10) {
                                ProgressView()
                                Text("Loading PC stats...")
                                    .font(.caption)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(24)
                            .background(Color.lvCard)
                            .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 22))
                        } else if let pc = pcStats {
                            pcLibraryCard(pc)
                            if !pc.bySource.isEmpty {
                                pcFoldersCard(pc)
                            }
                            if !pc.drives.isEmpty {
                                pcDrivesCard(pc)
                            }
                        }
                    } else {
                        HStack(spacing: 10) {
                            Image(systemName: "wifi.slash")
                                .foregroundStyle(Color.lvMuted)
                            Text("PC is offline — showing live iPhone stats only. Connect Tailscale for PC stats.")
                                .font(.caption)
                                .foregroundStyle(Color.lvMuted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(Color.lvCard)
                        .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 20))
                    }
                }
                .padding(16)
            }
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Storage & Stats")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        Task { await refreshAll() }
                    } label: {
                        if syncManager.isRefreshingStats || isLoadingPC {
                            ProgressView().scaleEffect(0.8)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .foregroundStyle(Color.lvIndigo)
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .refreshable {
                await refreshAll()
            }
            .task {
                await refreshAll()
            }
        }
    }

    private var phoneStorageCard: some View {
        let total = max(1, syncManager.deviceTotalCapacityBytes)
        let photosFrac = Double(syncManager.phonePhotosBytes) / Double(total)
        let videosFrac = Double(syncManager.phoneVideosBytes) / Double(total)
        let otherFrac = Double(phoneUsedOtherBytes) / Double(total)

        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label(config.deviceName, systemImage: "iphone")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.lvText)
                Spacer()
                if syncManager.deviceTotalCapacityBytes > 0 {
                    Text("\(ByteFormat.string(syncManager.deviceFreeBytes)) free")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvEmerald)
                }
            }

            if syncManager.deviceTotalCapacityBytes > 0 {
                GeometryReader { geo in
                    let w = geo.size.width
                    HStack(spacing: 2) {
                        RoundedRectangle(cornerRadius: 4)
                            .fill(Color.lvIndigo)
                            .frame(width: max(photosFrac > 0 ? 4 : 0, w * CGFloat(min(1, photosFrac))))
                        RoundedRectangle(cornerRadius: 4)
                            .fill(Color.lvCyan)
                            .frame(width: max(videosFrac > 0 ? 4 : 0, w * CGFloat(min(1, videosFrac))))
                        RoundedRectangle(cornerRadius: 4)
                            .fill(Color.lvMuted.opacity(0.35))
                            .frame(width: max(otherFrac > 0 ? 4 : 0, w * CGFloat(min(1, otherFrac))))
                        Spacer(minLength: 0)
                    }
                }
                .frame(height: 12)
                .padding(3)
                .background(Color.lvSurface)
                .clipShape(Capsule())

                HStack(spacing: 14) {
                    legendDot("Photos", color: Color.lvIndigo)
                    legendDot("Videos", color: Color.lvCyan)
                    legendDot("Apps & iOS", color: Color.lvMuted.opacity(0.5))
                    Spacer()
                    Text("\(ByteFormat.string(syncManager.deviceTotalCapacityBytes)) Drive")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Color.lvMuted)
                }
            } else {
                Text("Calculating iPhone storage...")
                    .font(.caption)
                    .foregroundStyle(Color.lvMuted)
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private var phoneMediaBreakdownCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("IPHONE PHOTO & VIDEO LIBRARY")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvIndigo)
                Spacer()
                Text(ByteFormat.string(syncManager.phoneTotalBytes))
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvText)
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                statTile(
                    icon: "photo.fill",
                    color: Color.lvIndigo,
                    title: "Photos",
                    count: "\(syncManager.phonePhotosCount)",
                    size: ByteFormat.string(syncManager.phonePhotosBytes),
                    footnote: syncManager.phoneLivePhotosCount > 0 ? "\(syncManager.phoneLivePhotosCount) Live Photos" : nil
                )
                statTile(
                    icon: "video.fill",
                    color: Color.lvCyan,
                    title: "Videos",
                    count: "\(syncManager.phoneVideosCount)",
                    size: ByteFormat.string(syncManager.phoneVideosBytes),
                    footnote: nil
                )
                statTile(
                    icon: "checkmark.icloud.fill",
                    color: Color.lvEmerald,
                    title: "Backed Up",
                    count: "\(syncManager.alreadySyncedCount)",
                    size: "\(syncManager.totalOnPhone) total",
                    footnote: nil
                )
                statTile(
                    icon: "arrow.up.circle.fill",
                    color: syncManager.pendingAssets.isEmpty ? Color.lvEmerald : Color.lvAmber,
                    title: "Pending Sync",
                    count: "\(syncManager.pendingAssets.count)",
                    size: ByteFormat.string(syncManager.pendingBytes),
                    footnote: nil
                )
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private func pcLibraryCard(_ pc: PCStorageStats) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("WINDOWS PC VAULT & WATCH")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvEmerald)
                Spacer()
                Text("Total: \(ByteFormat.string(pc.grandTotalBytes))")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvText)
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                statTile(
                    icon: "photo.on.rectangle.angled",
                    color: Color.lvIndigo,
                    title: "PC Photos",
                    count: "\(pc.photosCount)",
                    size: ByteFormat.string(pc.photosBytes),
                    footnote: pc.liveCompanionsCount > 0 ? "+\(pc.liveCompanionsCount) Live clips" : nil
                )
                statTile(
                    icon: "film",
                    color: Color.lvCyan,
                    title: "PC Videos",
                    count: "\(pc.videosCount)",
                    size: ByteFormat.string(pc.videosBytes),
                    footnote: nil
                )
                statTile(
                    icon: "lock.shield.fill",
                    color: Color.lvRose,
                    title: "Private Vault",
                    count: "\(pc.privateCount)",
                    size: ByteFormat.string(pc.privateBytes),
                    footnote: nil
                )
                statTile(
                    icon: "film.stack.fill",
                    color: Color.lvAmber,
                    title: "Watch Library",
                    count: "\(pc.moviesCount + pc.seriesEpisodesCount + pc.animeEpisodesCount)",
                    size: ByteFormat.string(pc.watchBytes),
                    footnote: "\(pc.moviesCount)M • \(pc.seriesEpisodesCount)S • \(pc.animeEpisodesCount)A"
                )
            }

            HStack(spacing: 12) {
                miniBadge(label: "AI Ready", value: "\(pc.aiIndexedCount)", color: Color.lvIndigo)
                miniBadge(label: "People", value: "\(pc.peopleCount)", color: Color.lvCyan)
                miniBadge(label: "GPS Places", value: "\(pc.gpsCount)", color: Color.lvEmerald)
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private func pcFoldersCard(_ pc: PCStorageStats) -> some View {
        let totalSourceBytes = pc.bySource.reduce(Int64(0)) { $0 + $1.totalBytes }
        let denominator = max(Int64(1), max(pc.grandTotalBytes, totalSourceBytes))
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("PC FOLDERS BREAKDOWN")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvIndigo)
                Spacer()
                Text("% of PC library")
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
            }

            ForEach(pc.bySource) { src in
                let frac = min(1.0, max(0.0, Double(src.totalBytes) / Double(denominator)))
                let pct = Int((frac * 100).rounded())
                VStack(alignment: .leading, spacing: 5) {
                    HStack {
                        Text(src.sourceLabel)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)
                        Spacer()
                        Text("\(src.totalCount) items • \(ByteFormat.string(src.totalBytes)) (\(pct)%)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(Color.lvMuted)
                    }
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.lvSurface)
                            if src.totalBytes > 0 {
                                Capsule()
                                    .fill(Color.lvIndigo)
                                    .frame(width: max(4, geo.size.width * CGFloat(frac)))
                            }
                        }
                    }
                    .frame(height: 6)
                }
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private func pcDrivesCard(_ pc: PCStorageStats) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PC DRIVES")
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color.lvCyan)

            ForEach(pc.drives) { drv in
                let usedFrac = min(1.0, max(0.0, drv.usedPercent / 100.0))
                let totalBytes = max(1.0, drv.totalGb * 1_073_741_824.0)
                let mediaFrac = min(usedFrac, max(0.0, Double(drv.mediaBytes) / totalBytes))
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Drive \(drv.mountpoint)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Spacer()
                        Text("\(String(format: "%.1f", drv.freeGb)) GB free / \(String(format: "%.0f", drv.totalGb)) GB (\(Int(drv.usedPercent.rounded()))% used)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(Color.lvMuted)
                    }
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.lvCard)
                            if usedFrac > 0 {
                                Capsule()
                                    .fill(Color.lvMuted.opacity(0.35))
                                    .frame(width: max(4, geo.size.width * CGFloat(usedFrac)))
                            }
                            if mediaFrac > 0 {
                                Capsule()
                                    .fill(Color.lvCyan)
                                    .frame(width: max(4, geo.size.width * CGFloat(mediaFrac)))
                            }
                        }
                    }
                    .frame(height: 7)

                    if drv.mediaBytes > 0 {
                        let mediaPct = Int(((Double(drv.mediaBytes) / totalBytes) * 100).rounded())
                        Text("LuminaVault media: \(ByteFormat.string(drv.mediaBytes)) (\(mediaPct)% of drive)")
                            .font(.caption2)
                            .foregroundStyle(Color.lvIndigo)
                    }
                }
                .padding(10)
                .background(Color.lvSurface)
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
        }
        .padding(16)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
    }

    private func statTile(icon: String, color: Color, title: String, count: String, size: String, footnote: String?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.caption)
                    .foregroundStyle(color)
                Text(title)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Color.lvMuted)
            }
            Text(count)
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(Color.lvText)
            Text(size)
                .font(.caption.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
            if let footnote {
                Text(footnote)
                    .font(.system(size: 10))
                    .foregroundStyle(Color.lvMuted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color.lvSurface)
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func miniBadge(label: String, value: String, color: Color) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.caption.weight(.bold).monospacedDigit())
                .foregroundStyle(color)
            Text(label)
                .font(.system(size: 10))
                .foregroundStyle(Color.lvMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(Color.lvSurface)
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func legendDot(_ title: String, color: Color) -> some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(title)
                .font(.caption2)
                .foregroundStyle(Color.lvMuted)
        }
    }

    private func refreshAll() async {
        await syncManager.refreshPhoneStatsOnly()
        if pcOnline {
            isLoadingPC = true
            pcStats = try? await APIClient.shared.getStats().pc
            isLoadingPC = false
        }
    }
}