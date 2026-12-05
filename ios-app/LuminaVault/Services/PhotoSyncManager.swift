import Foundation
import Photos
import UIKit
import Network
import UserNotifications
import CryptoKit

struct PendingSyncAsset: Identifiable {
    var id: String { asset.localIdentifier }
    let asset: PHAsset
    let filename: String
    let stem: String
    let fileSize: Int64
    let isVideo: Bool
    let isLivePhoto: Bool
    let isFavorite: Bool
    let albums: [String]
    let takenAtISO: String?
}

struct PhotoAlbumOption: Identifiable, Hashable {
    let id: String
    let title: String
    let count: Int
}

@MainActor
final class PhotoSyncManager: ObservableObject {
    static let shared = PhotoSyncManager()
    static let keepAlbumName = "Keep on iPhone"

    @Published var authStatus: PHAuthorizationStatus = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @Published var isScanningLibrary = false
    @Published var isSyncing = false
    @Published var hasCompletedDiffThisSession = false
    @Published var totalOnPhone = 0
    @Published var alreadySyncedCount = 0
    @Published var pendingAssets: [PendingSyncAsset] = []

    // Storage & Media Stats
    @Published var phonePhotosCount = 0
    @Published var phoneVideosCount = 0
    @Published var phoneLivePhotosCount = 0
    @Published var phonePhotosBytes: Int64 = 0
    @Published var phoneVideosBytes: Int64 = 0
    @Published var phoneTotalBytes: Int64 = 0
    @Published var deviceTotalCapacityBytes: Int64 = 0
    @Published var deviceFreeBytes: Int64 = 0
    @Published var isRefreshingStats = false

    @Published var uploadedThisSession = 0
    @Published var failedThisSession = 0
    @Published var failedIds: Set<String> = []
    @Published var currentAssetId = ""
    @Published var currentFilename = ""
    @Published var currentProgress: Double = 0
    @Published var currentBytesSent: Int64 = 0
    @Published var currentTotalBytes: Int64 = 0
    @Published var uploadSpeedBytesPerSec: Double = 0
    @Published var estimatedSecondsRemaining: TimeInterval? = nil
    @Published var syncDirectlyToVault = false
    @Published var statusMessage = "Tap Scan Library to check what's new"
    @Published var lastError: String? = nil

    // Free Up iPhone Space (Verified Cleanup + Keep on iPhone Protected Folder)
    @Published var isScanningCleanup = false
    @Published var isDeletingCleanup = false
    @Published var cleanupStatusText = ""
    @Published var verifiedCleanupAssets: [PendingSyncAsset] = []
    @Published var keptOnPhoneAssets: [PendingSyncAsset] = []
    @Published var userAlbums: [PhotoAlbumOption] = []

    var pendingBytes: Int64 {
        pendingAssets.reduce(0) { $0 + $1.fileSize }
    }

    var totalReclaimableBytes: Int64 {
        verifiedCleanupAssets.reduce(0) { $0 + $1.fileSize }
    }

    var keptOnPhoneBytes: Int64 {
        keptOnPhoneAssets.reduce(0) { $0 + $1.fileSize }
    }

    @Published var isOnWiFi = true

    var failedAssetsCount: Int {
        pendingAssets.filter { failedIds.contains($0.id) }.count
    }

    var isCharging: Bool {
        let state = UIDevice.current.batteryState
        return state == .charging || state == .full
    }

    var isLowBattery: Bool {
        let level = UIDevice.current.batteryLevel
        return level >= 0 && level < 0.20 && !isCharging
    }

    private var syncTask: Task<Void, Never>? = nil
    private let pathMonitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "com.luminavault.netmonitor")
    private let thumbManager = PHCachingImageManager()

    private init() {
        UIDevice.current.isBatteryMonitoringEnabled = true
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let wifi = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
            Task { @MainActor in
                self?.isOnWiFi = wifi
            }
        }
        pathMonitor.start(queue: monitorQueue)
        refreshDeviceDiskSpace()
    }

    func requestPermission() async -> Bool {
        let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        self.authStatus = status
        return status == .authorized || status == .limited
    }

    func refreshDeviceDiskSpace() {
        let homeURL = URL(fileURLWithPath: NSHomeDirectory())
        if let vals = try? homeURL.resourceValues(forKeys: [
            .volumeTotalCapacityKey,
            .volumeAvailableCapacityForImportantUsageKey,
            .volumeAvailableCapacityKey
        ]) {
            if let total = vals.volumeTotalCapacity {
                deviceTotalCapacityBytes = Int64(total)
            }
            if let availImportant = vals.volumeAvailableCapacityForImportantUsage {
                deviceFreeBytes = availImportant
            } else if let avail = vals.volumeAvailableCapacity {
                deviceFreeBytes = Int64(avail)
            }
        }
        if deviceTotalCapacityBytes == 0,
           let attrs = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory()) {
            deviceTotalCapacityBytes = (attrs[.systemSize] as? NSNumber)?.int64Value ?? 0
            deviceFreeBytes = (attrs[.systemFreeSize] as? NSNumber)?.int64Value ?? 0
        }
    }

    func refreshPhoneStatsOnly() async {
        guard !isRefreshingStats else { return }
        if authStatus != .authorized && authStatus != .limited {
            let granted = await requestPermission()
            if !granted { return }
        }
        isRefreshingStats = true
        defer { isRefreshingStats = false }

        refreshDeviceDiskSpace()
        let allAssets = await fetchAllPhotoAndVideoAssets()
        applyAssetMetrics(from: allAssets)

        if AppConfig.shared.isConfigured {
            await reportMetricsToPC(
                synced: hasCompletedDiffThisSession ? alreadySyncedCount : nil,
                pending: hasCompletedDiffThisSession ? pendingAssets.count : nil
            )
        }
    }

    private func applyAssetMetrics(from allAssets: [PendingSyncAsset]) {
        var pCount = 0
        var vCount = 0
        var lCount = 0
        var pBytes: Int64 = 0
        var vBytes: Int64 = 0

        for item in allAssets {
            if item.isVideo {
                vCount += 1
                vBytes += item.fileSize
            } else {
                pCount += 1
                pBytes += item.fileSize
                if item.isLivePhoto {
                    lCount += 1
                }
            }
        }

        self.totalOnPhone = allAssets.count
        self.phonePhotosCount = pCount
        self.phoneVideosCount = vCount
        self.phoneLivePhotosCount = lCount
        self.phonePhotosBytes = pBytes
        self.phoneVideosBytes = vBytes
        self.phoneTotalBytes = pBytes + vBytes
    }

    func runBackgroundSync() async {
        await scanLibraryAndDiff(autoStartSync: true)
        if let task = syncTask {
            await task.value
        }
    }

    func verifyPCBackupsAndResync(autoStartSync: Bool = true) async {
        await scanLibraryAndDiff(autoStartSync: autoStartSync, forceVerifyDisk: true, bypassNameCache: true)
    }

    func resetPCAndForceFullRebackup(autoStartSync: Bool = true) async {
        guard AppConfig.shared.isConfigured else {
            statusMessage = "Pair with your Windows PC first."
            return
        }
        if isSyncing { stopSync() }
        statusMessage = "Resetting PC sync records..."
        _ = try? await APIClient.shared.resetSyncState(folderName: AppConfig.shared.targetFolder)
        await scanLibraryAndDiff(autoStartSync: autoStartSync, forceVerifyDisk: false, bypassNameCache: true)
    }

    func prioritizeAsset(id: String) {
        guard let idx = pendingAssets.firstIndex(where: { $0.id == id }), idx > 0 else { return }
        let item = pendingAssets.remove(at: idx)
        pendingAssets.insert(item, at: 0)
        failedIds.remove(id)
        statusMessage = "Prioritized \(item.filename) to upload next"
    }

    func prioritizeAssets(ids: [String]) {
        let idSet = Set(ids)
        let prioritized = pendingAssets.filter { idSet.contains($0.id) }
        guard !prioritized.isEmpty else { return }
        let rest = pendingAssets.filter { !idSet.contains($0.id) }
        pendingAssets = prioritized + rest
        failedIds.subtract(idSet)
        statusMessage = "Prioritized \(prioritized.count) item(s) to upload next"
    }

    func retryFailed() {
        failedIds.removeAll()
        failedThisSession = 0
        lastError = nil
        if !isSyncing {
            startSync()
        }
    }

    func loadThumbnail(for asset: PHAsset, targetSize: CGSize = CGSize(width: 140, height: 140)) async -> UIImage? {
        await withCheckedContinuation { cont in
            let opts = PHImageRequestOptions()
            opts.deliveryMode = .opportunistic
            opts.resizeMode = .fast
            opts.isNetworkAccessAllowed = true
            opts.isSynchronous = false

            let lock = NSLock()
            var resumed = false

            thumbManager.requestImage(
                for: asset,
                targetSize: targetSize,
                contentMode: .aspectFill,
                options: opts
            ) { image, info in
                let isDegraded = (info?[PHImageResultIsDegradedKey] as? Bool) ?? false
                let isCancelled = (info?[PHImageCancelledKey] as? Bool) ?? false
                let hasError = info?[PHImageErrorKey] != nil

                guard !isDegraded || isCancelled || hasError else { return }

                lock.lock()
                let shouldResume = !resumed
                if shouldResume { resumed = true }
                lock.unlock()

                if shouldResume {
                    cont.resume(returning: (isCancelled || hasError) ? nil : image)
                }
            }
        }
    }

    // MARK: - Keep on iPhone (Protected Folder / Albums)
    func loadUserAlbums() {
        var found: [PhotoAlbumOption] = []
        let collections = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
        collections.enumerateObjects { col, _, _ in
            let assets = PHAsset.fetchAssets(in: col, options: nil)
            if let title = col.localizedTitle, !title.isEmpty {
                found.append(PhotoAlbumOption(id: col.localIdentifier, title: title, count: assets.count))
            }
        }
        userAlbums = found.sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }

    private func collectAlbumProtectedIds() -> Set<String> {
        var protected = AppConfig.shared.protectedAssetIds
        let selectedAlbumId = AppConfig.shared.protectedAlbumId

        let collections = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
        collections.enumerateObjects { col, _, _ in
            let isKeepAlbum = (col.localizedTitle?.caseInsensitiveCompare(Self.keepAlbumName) == .orderedSame)
            let isSelectedAlbum = !selectedAlbumId.isEmpty && col.localIdentifier == selectedAlbumId
            if isKeepAlbum || isSelectedAlbum {
                let assets = PHAsset.fetchAssets(in: col, options: nil)
                assets.enumerateObjects { asset, _, _ in
                    protected.insert(asset.localIdentifier)
                }
            }
        }
        return protected
    }

    func keepAssetsOnPhone(ids: Set<String>, saveToApplePhotosAlbum: Bool = true) async {
        guard !ids.isEmpty else { return }
        AppConfig.shared.protectedAssetIds.formUnion(ids)

        if saveToApplePhotosAlbum {
            let assetsToAdd = (verifiedCleanupAssets + keptOnPhoneAssets)
                .filter { ids.contains($0.id) }
                .map { $0.asset }
            if !assetsToAdd.isEmpty {
                await addAssetsToKeepAlbum(assetsToAdd)
            }
        }

        let newlyKept = verifiedCleanupAssets.filter { ids.contains($0.id) }
        if !newlyKept.isEmpty {
            verifiedCleanupAssets.removeAll { ids.contains($0.id) }
            let existing = Set(keptOnPhoneAssets.map { $0.id })
            keptOnPhoneAssets.insert(contentsOf: newlyKept.filter { !existing.contains($0.id) }, at: 0)
        }
        loadUserAlbums()
    }

    func unkeepAssetOnPhone(id: String) {
        AppConfig.shared.protectedAssetIds.remove(id)
        if let idx = keptOnPhoneAssets.firstIndex(where: { $0.id == id }) {
            let item = keptOnPhoneAssets.remove(at: idx)
            if !(AppConfig.shared.protectFavorites && item.asset.isFavorite) {
                verifiedCleanupAssets.append(item)
                verifiedCleanupAssets.sort { $0.fileSize > $1.fileSize }
            }
        }
    }

    private func addAssetsToKeepAlbum(_ assets: [PHAsset]) async {
        var existingCollection: PHAssetCollection? = nil
        let collections = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
        collections.enumerateObjects { col, _, stop in
            if col.localizedTitle?.caseInsensitiveCompare(Self.keepAlbumName) == .orderedSame {
                existingCollection = col
                stop.pointee = true
            }
        }

        try? await PHPhotoLibrary.shared().performChanges {
            if let col = existingCollection,
               let req = PHAssetCollectionChangeRequest(for: col) {
                req.addAssets(assets as NSArray)
            } else {
                let createReq = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: Self.keepAlbumName)
                createReq.addAssets(assets as NSArray)
            }
        }
    }

    // MARK: - Free Up iPhone Space (Hash-Verified 2-Way Cleanup)
    func scanForVerifiedSpaceCleanup() async {
        guard !isScanningCleanup && !isDeletingCleanup else { return }

        if authStatus != .authorized && authStatus != .limited {
            let granted = await requestPermission()
            if !granted {
                cleanupStatusText = "Photo Library permission denied."
                return
            }
        }

        guard AppConfig.shared.isConfigured else {
            cleanupStatusText = "Pair with your Windows PC first."
            return
        }

        isScanningCleanup = true
        cleanupStatusText = "Scanning iPhone library..."
        loadUserAlbums()

        let allAssets = await fetchAllPhotoAndVideoAssets()
        applyAssetMetrics(from: allAssets)
        let protectedIds = collectAlbumProtectedIds()
        let protectFavs = AppConfig.shared.protectFavorites

        var deletableList: [PendingSyncAsset] = []
        var keptList: [PendingSyncAsset] = []

        let chunkSize = 300
        for start in stride(from: 0, to: allAssets.count, by: chunkSize) {
            let end = min(start + chunkSize, allAssets.count)
            let slice = allAssets[start..<end]
            let checkItems = slice.map {
                SyncCheckItem(clientId: $0.id, filename: $0.filename, fileSize: $0.fileSize, fileHash: nil)
            }
            cleanupStatusText = "Verifying \(end) / \(allAssets.count) against PC disk..."
            if let res = try? await APIClient.shared.verifyBackedUp(items: checkItems) {
                let okSet = Set(res.verifiedClientIds)
                for item in slice where okSet.contains(item.id) && item.fileSize > 0 {
                    let isProtected = protectedIds.contains(item.id) || (protectFavs && item.asset.isFavorite)
                    if isProtected {
                        keptList.append(item)
                    } else {
                        deletableList.append(item)
                    }
                }
            }
        }

        verifiedCleanupAssets = deletableList.sorted { $0.fileSize > $1.fileSize }
        keptOnPhoneAssets = keptList.sorted { $0.fileSize > $1.fileSize }
        isScanningCleanup = false
        if verifiedCleanupAssets.isEmpty && keptOnPhoneAssets.isEmpty {
            cleanupStatusText = "No backed-up items found to clean up."
        } else if verifiedCleanupAssets.isEmpty {
            cleanupStatusText = "All \(keptOnPhoneAssets.count) backed-up item(s) are safely kept on iPhone."
        } else {
            cleanupStatusText = "\(verifiedCleanupAssets.count) ready to free (\(ByteFormat.string(totalReclaimableBytes))) • \(keptOnPhoneAssets.count) kept"
        }
    }

    func deleteVerifiedAssetsFromiPhone(ids: Set<String>) async -> Int {
        let targets = verifiedCleanupAssets.filter { ids.contains($0.id) }
        guard !targets.isEmpty else { return 0 }

        isDeletingCleanup = true
        defer { isDeletingCleanup = false }

        cleanupStatusText = "Computing SHA-256 hashes to double-verify..."
        var checkItems: [SyncCheckItem] = []
        let tempDir = FileManager.default.temporaryDirectory

        for item in targets {
            let resources = PHAssetResource.assetResources(for: item.asset)
            if let primary = Self.pickPrimaryResource(from: resources, mediaType: item.asset.mediaType) {
                let tmpURL = tempDir.appendingPathComponent("verify_\(UUID().uuidString)_\(item.filename)")
                defer { try? FileManager.default.removeItem(at: tmpURL) }
                if (try? await writeResource(primary, to: tmpURL)) != nil,
                   let hash = Self.computeCompatibleFileHash(url: tmpURL) {
                    checkItems.append(
                        SyncCheckItem(clientId: item.id, filename: item.filename, fileSize: item.fileSize, fileHash: hash)
                    )
                    continue
                }
            }
            checkItems.append(
                SyncCheckItem(clientId: item.id, filename: item.filename, fileSize: item.fileSize, fileHash: nil)
            )
        }

        var confirmedIds = Set<String>()
        for start in stride(from: 0, to: checkItems.count, by: 200) {
            let end = min(start + 200, checkItems.count)
            let slice = Array(checkItems[start..<end])
            if let res = try? await APIClient.shared.verifyBackedUp(items: slice) {
                confirmedIds.formUnion(res.verifiedClientIds)
            }
        }

        let phAssetsToDelete = targets.filter { confirmedIds.contains($0.id) }.map { $0.asset }
        guard !phAssetsToDelete.isEmpty else {
            cleanupStatusText = "Could not verify files on PC disk. Cancelled for safety."
            return 0
        }

        cleanupStatusText = "Deleting \(phAssetsToDelete.count) verified item(s) from iPhone..."
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetChangeRequest.deleteAssets(phAssetsToDelete as NSArray)
            }
            verifiedCleanupAssets.removeAll { confirmedIds.contains($0.id) }
            pendingAssets.removeAll { confirmedIds.contains($0.id) }
            totalOnPhone = max(0, totalOnPhone - phAssetsToDelete.count)
            refreshDeviceDiskSpace()
            cleanupStatusText = "Freed space by removing \(phAssetsToDelete.count) backed-up item(s)!"
            return phAssetsToDelete.count
        } catch {
            cleanupStatusText = "Deletion cancelled or failed: \(error.localizedDescription)"
            return 0
        }
    }

    nonisolated private static func computeCompatibleFileHash(url: URL) -> String? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = (attrs[.size] as? NSNumber)?.int64Value,
              let handle = try? FileHandle(forReadingFrom: url) else {
            return nil
        }
        defer { try? handle.close() }

        var hasher = SHA256()
        if size <= 80 * 1024 * 1024 {
            while true {
                let chunk = (try? handle.read(upToCount: 1024 * 1024)) ?? Data()
                if chunk.isEmpty { break }
                hasher.update(data: chunk)
            }
            return hasher.finalize().map { String(format: "%02x", $0) }.joined()
        }

        if let sizeData = "\(size)".data(using: .utf8) {
            hasher.update(data: sizeData)
        }
        let chunkSize = 2 * 1024 * 1024
        if let head = try? handle.read(upToCount: chunkSize), !head.isEmpty {
            hasher.update(data: head)
        }
        if size > Int64(chunkSize * 2) {
            try? handle.seek(toOffset: UInt64(size / 2))
            if let mid = try? handle.read(upToCount: chunkSize), !mid.isEmpty {
                hasher.update(data: mid)
            }
        }
        if size > Int64(chunkSize) {
            try? handle.seek(toOffset: UInt64(max(0, size - Int64(chunkSize))))
            if let tail = try? handle.read(upToCount: chunkSize), !tail.isEmpty {
                hasher.update(data: tail)
            }
        }
        let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
        return "fast_\(hex)"
    }

    private func fetchAllPhotoAndVideoAssets(
        albumIds: Set<String> = [],
        skipScreenshots: Bool = false
    ) async -> [PendingSyncAsset] {
        let keepName = Self.keepAlbumName
        return await Task.detached(priority: .userInitiated) { () -> [PendingSyncAsset] in
            let isoFormatter = ISO8601DateFormatter()

            // Map every asset localIdentifier to its Apple Photos user album titles
            var assetIdToAlbums: [String: [String]] = [:]
            let allUserAlbums = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
            allUserAlbums.enumerateObjects { col, _, _ in
                guard let title = col.localizedTitle?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !title.isEmpty,
                      title.caseInsensitiveCompare(keepName) != .orderedSame else {
                    return
                }
                let albumAssets = PHAsset.fetchAssets(in: col, options: nil)
                albumAssets.enumerateObjects { asset, _, _ in
                    var existing = assetIdToAlbums[asset.localIdentifier] ?? []
                    if !existing.contains(title) {
                        existing.append(title)
                        assetIdToAlbums[asset.localIdentifier] = existing
                    }
                }
            }

            var collected: [PendingSyncAsset] = []
            var seenIds = Set<String>()

            func appendAsset(_ asset: PHAsset) {
                guard !seenIds.contains(asset.localIdentifier) else { return }
                guard asset.mediaType == .image || asset.mediaType == .video else { return }
                if skipScreenshots && asset.mediaSubtypes.contains(.photoScreenshot) {
                    return
                }
                seenIds.insert(asset.localIdentifier)

                let resources = PHAssetResource.assetResources(for: asset)
                let primary = Self.pickPrimaryResource(from: resources, mediaType: asset.mediaType)
                let filename = primary?.originalFilename
                    ?? "IMG_\(asset.localIdentifier.prefix(8)).\(asset.mediaType == .video ? "MOV" : "HEIC")"
                let stem = (filename as NSString).deletingPathExtension
                let fSize = (primary?.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? 0
                let takenISO = asset.creationDate.map { isoFormatter.string(from: $0) }
                let isLive = asset.mediaSubtypes.contains(.photoLive)
                let albumsForAsset = assetIdToAlbums[asset.localIdentifier] ?? []

                collected.append(
                    PendingSyncAsset(
                        asset: asset,
                        filename: filename,
                        stem: stem,
                        fileSize: fSize,
                        isVideo: asset.mediaType == .video,
                        isLivePhoto: isLive,
                        isFavorite: asset.isFavorite,
                        albums: albumsForAsset,
                        takenAtISO: takenISO
                    )
                )
            }

            let opts = PHFetchOptions()
            opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]

            if albumIds.isEmpty {
                let result = PHAsset.fetchAssets(with: opts)
                collected.reserveCapacity(result.count)
                result.enumerateObjects { asset, _, _ in
                    appendAsset(asset)
                }
            } else {
                let collections = PHAssetCollection.fetchAssetCollections(
                    withLocalIdentifiers: Array(albumIds),
                    options: nil
                )
                collections.enumerateObjects { col, _, _ in
                    let result = PHAsset.fetchAssets(in: col, options: opts)
                    result.enumerateObjects { asset, _, _ in
                        appendAsset(asset)
                    }
                }
            }

            return collected
        }.value
    }

    private func reportMetricsToPC(synced: Int?, pending: Int?) async {
        try? await APIClient.shared.reportPhone(
            total: totalOnPhone,
            synced: synced,
            pending: pending,
            photosCount: phonePhotosCount,
            videosCount: phoneVideosCount,
            photosBytes: phonePhotosBytes,
            videosBytes: phoneVideosBytes,
            totalBytes: phoneTotalBytes,
            deviceTotalBytes: deviceTotalCapacityBytes,
            deviceFreeBytes: deviceFreeBytes
        )
    }

    private func syncAlbumsAndFavoritesInBackground(_ items: [PendingSyncAsset]) {
        let targets = items.filter { !$0.albums.isEmpty || $0.isFavorite }
        guard !targets.isEmpty else { return }
        Task {
            let chunkSize = 200
            for start in stride(from: 0, to: targets.count, by: chunkSize) {
                let end = min(start + chunkSize, targets.count)
                let payload = targets[start..<end].map {
                    SyncMetadataItem(
                        filename: $0.filename,
                        fileSize: $0.fileSize,
                        fileHash: nil,
                        albums: $0.albums,
                        isFavorite: $0.isFavorite
                    )
                }
                _ = try? await APIClient.shared.syncMetadata(items: payload)
            }
        }
    }

    func scanLibraryAndDiff(
        autoStartSync: Bool = false,
        forceVerifyDisk: Bool = false,
        bypassNameCache: Bool = false
    ) async {
        guard !isScanningLibrary && !isSyncing else { return }

        if authStatus != .authorized && authStatus != .limited {
            let granted = await requestPermission()
            if !granted {
                statusMessage = "Photo Library permission denied. Enable it in iOS Settings."
                return
            }
        }

        guard AppConfig.shared.isConfigured else {
            statusMessage = "Pair with your Windows PC first."
            return
        }

        isScanningLibrary = true
        lastError = nil
        statusMessage = forceVerifyDisk
            ? "Verifying files on PC disk..."
            : "Scanning iPhone Photo Library..."
        refreshDeviceDiskSpace()
        loadUserAlbums()

        do {
            if forceVerifyDisk {
                _ = try? await APIClient.shared.verifySyncDisk(
                    folderName: AppConfig.shared.targetFolder,
                    forceAll: true
                )
            }

            let selectedAlbums = AppConfig.shared.selectedBackupAlbumIds
            let skipShots = AppConfig.shared.skipScreenshotsOnBackup
            let allAssets = await fetchAllPhotoAndVideoAssets(
                albumIds: selectedAlbums,
                skipScreenshots: skipShots
            )
            applyAssetMetrics(from: allAssets)

            statusMessage = "Comparing \(allAssets.count) items against PC disk..."

            var remainingCandidates: [PendingSyncAsset] = []
            var matchedAssets: [PendingSyncAsset] = []

            if bypassNameCache {
                remainingCandidates = allAssets
            } else {
                let syncedNamesRes = try await APIClient.shared.getSyncedNames(folderName: AppConfig.shared.targetFolder)
                let knownFilenames = Set((syncedNamesRes.filenames ?? []).map { $0.lowercased() })
                let knownStems = Set((syncedNamesRes.stems ?? []).map { $0.lowercased() })

                for item in allAssets {
                    let fnameLower = item.filename.lowercased()
                    let stemLower = item.stem.lowercased()
                    if knownFilenames.contains(fnameLower) || (stemLower.count >= 3 && knownStems.contains(stemLower)) {
                        matchedAssets.append(item)
                    } else {
                        remainingCandidates.append(item)
                    }
                }
            }

            var finalPending: [PendingSyncAsset] = []
            let chunkSize = 300
            for start in stride(from: 0, to: remainingCandidates.count, by: chunkSize) {
                let end = min(start + chunkSize, remainingCandidates.count)
                let slice = remainingCandidates[start..<end]
                let checkItems = slice.map {
                    SyncCheckItem(
                        clientId: $0.id,
                        filename: $0.filename,
                        fileSize: $0.fileSize,
                        fileHash: nil,
                        takenAt: $0.takenAtISO
                    )
                }
                if let res = try? await APIClient.shared.syncCheck(items: checkItems) {
                    let syncedSet = Set(res.results.filter { $0.synced }.map { $0.clientId })
                    for item in slice {
                        if syncedSet.contains(item.id) {
                            matchedAssets.append(item)
                        } else {
                            finalPending.append(item)
                        }
                    }
                } else {
                    finalPending.append(contentsOf: slice)
                }
            }

            self.alreadySyncedCount = matchedAssets.count
            self.pendingAssets = finalPending
            self.failedIds.removeAll()
            self.hasCompletedDiffThisSession = true
            self.isScanningLibrary = false

            await reportMetricsToPC(synced: matchedAssets.count, pending: finalPending.count)
            syncAlbumsAndFavoritesInBackground(matchedAssets)

            if finalPending.isEmpty {
                self.statusMessage = "100% Backed Up • Everything is safe on your PC!"
            } else {
                let largeCount = finalPending.filter { $0.isVideo && $0.fileSize >= 100 * 1024 * 1024 }.count
                self.statusMessage = "\(finalPending.count) new item(s) ready (\(largeCount) large 4K videos)"
                if autoStartSync {
                    startSync()
                }
            }
        } catch {
            self.isScanningLibrary = false
            self.lastError = error.localizedDescription
            self.statusMessage = "Check failed: \(error.localizedDescription)"
        }
    }

    func startSync() {
        guard !isSyncing, !pendingAssets.isEmpty else { return }

        if AppConfig.shared.wifiOnlySync && !isOnWiFi {
            statusMessage = "Waiting for Wi-Fi (Wi-Fi Only mode enabled)"
            return
        }

        if AppConfig.shared.pauseSyncBelow20Battery && isLowBattery {
            statusMessage = "Paused — battery below 20% (plug in to resume)"
            return
        }

        requestLocalNotificationPermissionIfNeeded()

        isSyncing = true
        lastError = nil
        uploadedThisSession = 0
        failedThisSession = 0
        uploadSpeedBytesPerSec = 0
        estimatedSecondsRemaining = nil
        UIApplication.shared.isIdleTimerDisabled = true

        if AppConfig.shared.keepAliveWhileSyncing {
            BackgroundKeepAlive.shared.start()
        }

        let sessionStart = Date()

        syncTask = Task {
            var bgTaskId: UIBackgroundTaskIdentifier = .invalid
            bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "LuminaVaultSync") {
                if bgTaskId != .invalid {
                    UIApplication.shared.endBackgroundTask(bgTaskId)
                    bgTaskId = .invalid
                }
            }
            defer {
                if bgTaskId != .invalid {
                    UIApplication.shared.endBackgroundTask(bgTaskId)
                    bgTaskId = .invalid
                }
                Task { @MainActor in
                    BackgroundKeepAlive.shared.stop()
                    UIApplication.shared.isIdleTimerDisabled = false
                    self.isSyncing = false
                    self.currentAssetId = ""
                    self.currentFilename = ""
                    self.currentProgress = 0
                    self.currentBytesSent = 0
                    self.currentTotalBytes = 0
                    self.uploadSpeedBytesPerSec = 0
                    self.estimatedSecondsRemaining = nil
                    self.refreshDeviceDiskSpace()
                    await self.reportMetricsToPC(synced: self.alreadySyncedCount, pending: self.pendingAssets.count)
                }
            }

            var completedBytesThisSession: Int64 = 0
            var pausedForChargingVideos = false
            var pausedForBattery = false

            while !Task.isCancelled {
                if AppConfig.shared.wifiOnlySync && !self.isOnWiFi {
                    self.statusMessage = "Paused — switched off Wi-Fi"
                    break
                }

                if AppConfig.shared.pauseSyncBelow20Battery && self.isLowBattery {
                    pausedForBattery = true
                    self.statusMessage = "Paused — battery below 20% (plug in to resume)"
                    break
                }

                let deferLargeVideos = AppConfig.shared.videosOnlyWhileCharging && !self.isCharging
                guard let item = self.pendingAssets.first(where: { candidate in
                    if self.failedIds.contains(candidate.id) { return false }
                    if deferLargeVideos && candidate.isVideo && candidate.fileSize >= 80 * 1024 * 1024 {
                        return false
                    }
                    return true
                }) else {
                    if deferLargeVideos && self.pendingAssets.contains(where: { !self.failedIds.contains($0.id) && $0.isVideo }) {
                        pausedForChargingVideos = true
                    }
                    break
                }

                self.currentAssetId = item.id
                self.currentFilename = item.filename
                self.currentProgress = 0.01
                self.currentBytesSent = 0
                self.currentTotalBytes = item.fileSize
                self.statusMessage = self.syncDirectlyToVault
                    ? "Uploading to Vault: \(item.filename)..."
                    : "Uploading \(item.filename)..."

                let makePrivate = self.syncDirectlyToVault

                do {
                    try await self.uploadSingleAsset(item, makePrivate: makePrivate) { pct, sent, total in
                        Task { @MainActor in
                            self.currentProgress = pct
                            self.currentBytesSent = sent
                            self.currentTotalBytes = total

                            let elapsed = Date().timeIntervalSince(sessionStart)
                            if elapsed > 0.8 {
                                let totalSent = completedBytesThisSession + sent
                                let speed = Double(totalSent) / elapsed
                                self.uploadSpeedBytesPerSec = speed
                                if speed > 1024 {
                                    let totalPendingBytes = self.pendingAssets.reduce(Int64(0)) { $0 + $1.fileSize }
                                    let remainingBytes = max(Int64(0), totalPendingBytes - sent)
                                    self.estimatedSecondsRemaining = Double(remainingBytes) / speed
                                }
                            }
                        }
                    }

                    completedBytesThisSession += item.fileSize
                    self.uploadedThisSession += 1
                    self.alreadySyncedCount += 1
                    self.pendingAssets.removeAll { $0.id == item.id }
                } catch {
                    self.failedIds.insert(item.id)
                    self.failedThisSession += 1
                    self.lastError = "\(item.filename): \(error.localizedDescription)"
                }
            }

            if Task.isCancelled {
                self.statusMessage = "Sync paused (\(self.uploadedThisSession) uploaded)"
            } else if pausedForBattery {
                self.statusMessage = "Paused — battery below 20% (\(self.uploadedThisSession) uploaded)"
            } else if pausedForChargingVideos {
                self.statusMessage = "Photos backed up • 4K videos waiting for charger"
            } else if self.pendingAssets.isEmpty {
                self.statusMessage = "All \(self.totalOnPhone) items 100% Backed Up!"
                if self.uploadedThisSession > 0 {
                    self.sendCompletionNotification(
                        title: "LuminaVault Backup Complete",
                        body: "Uploaded \(self.uploadedThisSession) item(s) safely to your Windows PC."
                    )
                }
            } else {
                self.statusMessage = "Finished batch: \(self.uploadedThisSession) uploaded, \(self.pendingAssets.count) left"
                if self.uploadedThisSession > 0 {
                    self.sendCompletionNotification(
                        title: "LuminaVault Batch Finished",
                        body: "\(self.uploadedThisSession) uploaded, \(self.pendingAssets.count) remaining."
                    )
                }
            }
        }
    }

    func stopSync() {
        syncTask?.cancel()
        syncTask = nil
        isSyncing = false
        BackgroundKeepAlive.shared.stop()
        UIApplication.shared.isIdleTimerDisabled = false
        statusMessage = "Sync paused"
    }

    private func requestLocalNotificationPermissionIfNeeded() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    private func sendCompletionNotification(title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let req = UNNotificationRequest(
            identifier: "lv_sync_\(UUID().uuidString)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    private func uploadSingleAsset(
        _ item: PendingSyncAsset,
        makePrivate: Bool,
        onProgress: @escaping @Sendable (Double, Int64, Int64) -> Void
    ) async throws {
        let resources = PHAssetResource.assetResources(for: item.asset)
        guard let primary = Self.pickPrimaryResource(from: resources, mediaType: item.asset.mediaType) else {
            throw NSError(domain: "LuminaVault", code: 1, userInfo: [NSLocalizedDescriptionKey: "Missing asset resource"])
        }

        let tempDir = FileManager.default.temporaryDirectory
        let primaryTempURL = tempDir.appendingPathComponent("\(UUID().uuidString)_\(item.filename)")
        defer { try? FileManager.default.removeItem(at: primaryTempURL) }

        try await writeResource(primary, to: primaryTempURL)

        let attrs = try FileManager.default.attributesOfItem(atPath: primaryTempURL.path)
        let actualSize = (attrs[.size] as? NSNumber)?.int64Value ?? item.fileSize

        if let fileHash = Self.computeCompatibleFileHash(url: primaryTempURL),
           let checkRes = try? await APIClient.shared.syncCheck(
               items: [
                   SyncCheckItem(
                       clientId: item.id,
                       filename: item.filename,
                       fileSize: actualSize,
                       fileHash: fileHash,
                       takenAt: item.takenAtISO
                   )
               ]
           ),
           checkRes.results.first?.synced == true {
            if !item.albums.isEmpty || item.isFavorite {
                _ = try? await APIClient.shared.syncMetadata(items: [
                    SyncMetadataItem(
                        filename: item.filename,
                        fileSize: actualSize,
                        fileHash: fileHash,
                        albums: item.albums,
                        isFavorite: item.isFavorite
                    )
                ])
            }
            onProgress(1.0, actualSize, actualSize)
            return
        }

        let stableId = item.id.replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "_", options: .regularExpression)
        _ = try await BackgroundUploader.shared.uploadFileResumable(
            fileURL: primaryTempURL,
            uploadId: "p_\(stableId)",
            filename: item.filename,
            takenAt: item.takenAtISO,
            makePrivate: makePrivate,
            albums: item.albums,
            isFavorite: item.isFavorite
        ) { pct, sent, total in
            onProgress(pct * (item.isLivePhoto ? 0.90 : 1.0), sent, total)
        }

        if item.isLivePhoto, let pairedMov = Self.pickPairedVideoResource(from: resources) {
            let movFilename = "\(item.stem).MOV"
            let movTempURL = tempDir.appendingPathComponent("\(UUID().uuidString)_\(movFilename)")
            defer { try? FileManager.default.removeItem(at: movTempURL) }

            if (try? await writeResource(pairedMov, to: movTempURL)) != nil {
                _ = try? await BackgroundUploader.shared.uploadFileResumable(
                    fileURL: movTempURL,
                    uploadId: "m_\(stableId)",
                    filename: movFilename,
                    takenAt: item.takenAtISO,
                    makePrivate: makePrivate
                ) { _, _, _ in }
            }
        }

        onProgress(1.0, actualSize, actualSize)
    }

    private func writeResource(_ resource: PHAssetResource, to destURL: URL) async throws {
        try? FileManager.default.removeItem(at: destURL)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true

        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            PHAssetResourceManager.default().writeData(for: resource, toFile: destURL, options: options) { error in
                if let error = error {
                    cont.resume(throwing: error)
                } else {
                    cont.resume(returning: ())
                }
            }
        }
    }

    nonisolated private static func pickPrimaryResource(from resources: [PHAssetResource], mediaType: PHAssetMediaType) -> PHAssetResource? {
        if mediaType == .video {
            return resources.first(where: { $0.type == .fullSizeVideo })
                ?? resources.first(where: { $0.type == .video })
                ?? resources.first
        } else {
            return resources.first(where: { $0.type == .fullSizePhoto })
                ?? resources.first(where: { $0.type == .photo })
                ?? resources.first
        }
    }

    nonisolated private static func pickPairedVideoResource(from resources: [PHAssetResource]) -> PHAssetResource? {
        return resources.first(where: { $0.type == .fullSizePairedVideo })
            ?? resources.first(where: { $0.type == .pairedVideo })
    }
}