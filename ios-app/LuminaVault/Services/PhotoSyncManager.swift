import Foundation
import Photos
import UIKit
import Network

struct PendingSyncAsset: Identifiable {
    var id: String { asset.localIdentifier }
    let asset: PHAsset
    let filename: String
    let stem: String
    let fileSize: Int64
    let isVideo: Bool
    let isLivePhoto: Bool
    let takenAtISO: String?
}

@MainActor
final class PhotoSyncManager: ObservableObject {
    static let shared = PhotoSyncManager()

    @Published var authStatus: PHAuthorizationStatus = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @Published var isScanningLibrary = false
    @Published var isSyncing = false
    @Published var totalOnPhone = 0
    @Published var alreadySyncedCount = 0
    @Published var pendingAssets: [PendingSyncAsset] = []

    @Published var uploadedThisSession = 0
    @Published var failedThisSession = 0
    @Published var currentFilename = ""
    @Published var currentProgress: Double = 0
    @Published var statusMessage = "Tap Scan Library to check what's new"
    @Published var lastError: String? = nil

    @Published var isOnWiFi = true

    private var syncTask: Task<Void, Never>? = nil
    private let pathMonitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "com.luminavault.netmonitor")

    private init() {
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let wifi = path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet)
            Task { @MainActor in
                self?.isOnWiFi = wifi
            }
        }
        pathMonitor.start(queue: monitorQueue)
    }

    func requestPermission() async -> Bool {
        let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        self.authStatus = status
        return status == .authorized || status == .limited
    }

    func runBackgroundSync() async {
        await scanLibraryAndDiff(autoStartSync: true)
        if let task = syncTask {
            await task.value
        }
    }

    func scanLibraryAndDiff(autoStartSync: Bool = false) async {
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
        statusMessage = "Scanning iPhone Photo Library..."

        do {
            // 1. Fetch all photos & videos Oldest First
            let allAssets = await Task.detached(priority: .userInitiated) { () -> [PendingSyncAsset] in
                let opts = PHFetchOptions()
                opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
                let result = PHAsset.fetchAssets(with: opts)

                let isoFormatter = ISO8601DateFormatter()
                var collected: [PendingSyncAsset] = []
                collected.reserveCapacity(result.count)

                result.enumerateObjects { asset, _, _ in
                    guard asset.mediaType == .image || asset.mediaType == .video else { return }
                    let resources = PHAssetResource.assetResources(for: asset)
                    let primary = Self.pickPrimaryResource(from: resources, mediaType: asset.mediaType)
                    let filename = primary?.originalFilename ?? "IMG_\(asset.localIdentifier.prefix(8)).\(asset.mediaType == .video ? "MOV" : "HEIC")"
                    let stem = (filename as NSString).deletingPathExtension
                    let fSize = (primary?.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? 0
                    let takenISO = asset.creationDate.map { isoFormatter.string(from: $0) }
                    let isLive = asset.mediaSubtypes.contains(.photoLive)

                    collected.append(
                        PendingSyncAsset(
                            asset: asset,
                            filename: filename,
                            stem: stem,
                            fileSize: fSize,
                            isVideo: asset.mediaType == .video,
                            isLivePhoto: isLive,
                            takenAtISO: takenISO
                        )
                    )
                }
                return collected
            }.value

            self.totalOnPhone = allAssets.count
            statusMessage = "Reporting \(allAssets.count) items to PC..."

            // 2. Report live phone_total to PC
            try? await APIClient.shared.reportPhoneTotal(allAssets.count)

            // 3. Fast diff against synced-names (includes Shortcut stems + filenames)
            statusMessage = "Comparing against PC backups..."
            let syncedNamesRes = try await APIClient.shared.getSyncedNames(folderName: AppConfig.shared.targetFolder)
            let knownFilenames = Set((syncedNamesRes.filenames ?? []).map { $0.lowercased() })
            let knownStems = Set((syncedNamesRes.stems ?? []).map { $0.lowercased() })

            var remainingCandidates: [PendingSyncAsset] = []
            var matchedCount = 0

            for item in allAssets {
                let fnameLower = item.filename.lowercased()
                let stemLower = item.stem.lowercased()
                if knownFilenames.contains(fnameLower) || (stemLower.count >= 3 && knownStems.contains(stemLower)) {
                    matchedCount += 1
                } else {
                    remainingCandidates.append(item)
                }
            }

            // 4. Double-check remaining candidates against /api/sync/check (catches other folders/sizes)
            var finalPending: [PendingSyncAsset] = []
            let chunkSize = 300
            for start in stride(from: 0, to: remainingCandidates.count, by: chunkSize) {
                let end = min(start + chunkSize, remainingCandidates.count)
                let slice = remainingCandidates[start..<end]
                let checkItems = slice.map {
                    SyncCheckItem(clientId: $0.id, filename: $0.filename, fileSize: $0.fileSize, fileHash: nil)
                }
                if let res = try? await APIClient.shared.syncCheck(items: checkItems) {
                    let syncedSet = Set(res.results.filter { $0.synced }.map { $0.clientId })
                    for item in slice {
                        if syncedSet.contains(item.id) {
                            matchedCount += 1
                        } else {
                            finalPending.append(item)
                        }
                    }
                } else {
                    finalPending.append(contentsOf: slice)
                }
            }

            self.alreadySyncedCount = matchedCount
            self.pendingAssets = finalPending
            self.isScanningLibrary = false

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

        isSyncing = true
        lastError = nil
        uploadedThisSession = 0
        failedThisSession = 0
        UIApplication.shared.isIdleTimerDisabled = true

        let itemsToUpload = pendingAssets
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
                    UIApplication.shared.isIdleTimerDisabled = false
                    self.isSyncing = false
                    self.currentFilename = ""
                    self.currentProgress = 0
                }
            }

            for item in itemsToUpload {
                if Task.isCancelled { break }
                if AppConfig.shared.wifiOnlySync && !self.isOnWiFi {
                    self.statusMessage = "Paused — switched off Wi-Fi"
                    break
                }

                self.currentFilename = item.filename
                self.currentProgress = 0.02
                self.statusMessage = "Uploading \(item.filename)..."

                do {
                    try await self.uploadSingleAsset(item) { pct in
                        Task { @MainActor in
                            self.currentProgress = pct
                        }
                    }

                    self.uploadedThisSession += 1
                    self.alreadySyncedCount += 1
                    self.pendingAssets.removeAll { $0.id == item.id }
                } catch {
                    self.failedThisSession += 1
                    self.lastError = "\(item.filename): \(error.localizedDescription)"
                }
            }

            if Task.isCancelled {
                self.statusMessage = "Sync paused (\(self.uploadedThisSession) uploaded)"
            } else if self.pendingAssets.isEmpty {
                self.statusMessage = "All \(self.totalOnPhone) items 100% Backed Up!"
            } else {
                self.statusMessage = "Finished batch: \(self.uploadedThisSession) uploaded, \(self.pendingAssets.count) left"
            }
        }
    }

    func stopSync() {
        syncTask?.cancel()
        syncTask = nil
        isSyncing = false
        UIApplication.shared.isIdleTimerDisabled = false
        statusMessage = "Sync paused"
    }

    private func uploadSingleAsset(
        _ item: PendingSyncAsset,
        onProgress: @escaping @Sendable (Double) -> Void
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

        if actualSize <= 20 * 1024 * 1024 {
            onProgress(0.35)
            try await APIClient.shared.uploadFileRaw(
                fileURL: primaryTempURL,
                filename: item.filename,
                takenAt: item.takenAtISO
            )
            onProgress(0.90)
        } else {
            try await APIClient.shared.uploadFileChunked(
                fileURL: primaryTempURL,
                filename: item.filename,
                takenAt: item.takenAtISO
            ) { pct in
                onProgress(pct * 0.90)
            }
        }

        // If Live Photo, also upload its paired .MOV with the exact same stem so PC auto-pairs it
        if item.isLivePhoto, let pairedMov = Self.pickPairedVideoResource(from: resources) {
            let movFilename = "\(item.stem).MOV"
            let movTempURL = tempDir.appendingPathComponent("\(UUID().uuidString)_\(movFilename)")
            defer { try? FileManager.default.removeItem(at: movTempURL) }

            if (try? await writeResource(pairedMov, to: movTempURL)) != nil {
                try? await APIClient.shared.uploadFileRaw(
                    fileURL: movTempURL,
                    filename: movFilename,
                    takenAt: item.takenAtISO
                )
            }
        }

        onProgress(1.0)
    }

    private func writeResource(_ resource: PHAssetResource, to destURL: URL) async throws {
        try? FileManager.default.removeItem(at: destURL)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true // Automatically downloads from iCloud if offloaded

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