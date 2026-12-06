import Foundation

struct OfflineMediaItem: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let filename: String
    let localFilename: String
    let subtitleFilename: String?
    let posterUrl: String?
    let fileSize: Int64
    var watchProgress: Double
    var duration: Double
    var watchCompleted: Bool
    var needsProgressSync: Bool
    let downloadedAt: Date
}

@MainActor
final class OfflineManager: ObservableObject {
    static let shared = OfflineManager()

    @Published var items: [OfflineMediaItem] = []
    @Published var activeDownloadIds: Set<Int> = []
    @Published var downloadError: String? = nil

    private let folderURL: URL
    private let manifestURL: URL

    var totalStorageBytes: Int64 {
        items.reduce(0) { $0 + $1.fileSize }
    }

    private init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        self.folderURL = docs.appendingPathComponent("OfflineTravel", isDirectory: true)
        self.manifestURL = folderURL.appendingPathComponent("manifest.json")
        try? FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
        loadManifest()
    }

    func isDownloaded(_ id: Int) -> Bool {
        guard let item = items.first(where: { $0.id == id }) else { return false }
        return FileManager.default.fileExists(atPath: folderURL.appendingPathComponent(item.localFilename).path)
    }

    func isDownloading(_ id: Int) -> Bool {
        activeDownloadIds.contains(id)
    }

    func item(for id: Int) -> OfflineMediaItem? {
        items.first(where: { $0.id == id })
    }

    func localVideoURL(for id: Int) -> URL? {
        guard let item = items.first(where: { $0.id == id }) else { return nil }
        let url = folderURL.appendingPathComponent(item.localFilename)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func localSubtitleText(for id: Int) -> String? {
        guard let item = items.first(where: { $0.id == id }),
              let subName = item.subtitleFilename else { return nil }
        let url = folderURL.appendingPathComponent(subName)
        return try? String(contentsOf: url, encoding: .utf8)
    }

    func download(
        id: Int,
        title: String,
        filename: String,
        streamUrl: String,
        subtitleUrl: String?,
        posterUrl: String?,
        initialProgress: Double,
        duration: Double
    ) async {
        guard !activeDownloadIds.contains(id), !isDownloaded(id) else { return }
        activeDownloadIds.insert(id)
        downloadError = nil

        defer { activeDownloadIds.remove(id) }

        do {
            let ext = (filename as NSString).pathExtension
            let cleanExt = ext.isEmpty ? "mp4" : ext
            let tempURL = try await APIClient.shared.downloadToTemp(
                pathOrURL: streamUrl,
                fileExtension: cleanExt
            )

            let localFilename = "media_\(id).\(cleanExt)"
            let destURL = folderURL.appendingPathComponent(localFilename)
            try? FileManager.default.removeItem(at: destURL)
            try FileManager.default.moveItem(at: tempURL, to: destURL)

            let attrs = try FileManager.default.attributesOfItem(atPath: destURL.path)
            let fSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0

            var subFilename: String? = nil
            if let subPath = subtitleUrl,
               let vtt = await APIClient.shared.fetchSubtitles(pathOrURL: subPath) {
                let sName = "sub_\(id).vtt"
                let sURL = folderURL.appendingPathComponent(sName)
                try? vtt.write(to: sURL, atomically: true, encoding: .utf8)
                subFilename = sName
            }

            let entry = OfflineMediaItem(
                id: id,
                title: title,
                filename: filename,
                localFilename: localFilename,
                subtitleFilename: subFilename,
                posterUrl: posterUrl,
                fileSize: fSize,
                watchProgress: initialProgress,
                duration: duration,
                watchCompleted: false,
                needsProgressSync: false,
                downloadedAt: Date()
            )
            items.removeAll { $0.id == id }
            items.insert(entry, at: 0)
            saveManifest()
        } catch {
            downloadError = error.localizedDescription
        }
    }

    func remove(id: Int) {
        if let existing = items.first(where: { $0.id == id }) {
            try? FileManager.default.removeItem(at: folderURL.appendingPathComponent(existing.localFilename))
            if let sub = existing.subtitleFilename {
                try? FileManager.default.removeItem(at: folderURL.appendingPathComponent(sub))
            }
        }
        items.removeAll { $0.id == id }
        saveManifest()
    }

    func updateOfflineProgress(id: Int, progress: Double, duration: Double, completed: Bool? = nil) {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        items[idx].watchProgress = max(0, progress)
        if duration > 0 {
            items[idx].duration = duration
        }
        if let completed {
            items[idx].watchCompleted = completed
        } else if items[idx].duration > 60 && progress >= items[idx].duration * 0.93 {
            items[idx].watchCompleted = true
        }
        items[idx].needsProgressSync = true
        saveManifest()
    }

    func syncPendingProgress() async {
        let pendingIds = items.filter { $0.needsProgressSync }.map(\.id)
        guard !pendingIds.isEmpty else { return }

        for id in pendingIds {
            guard let entry = items.first(where: { $0.id == id && $0.needsProgressSync }) else {
                continue
            }
            do {
                try await APIClient.shared.saveMovieProgress(
                    movieId: entry.id,
                    progress: entry.watchProgress,
                    duration: entry.duration,
                    completed: entry.watchCompleted
                )
                if let currentIdx = items.firstIndex(where: { $0.id == id }) {
                    items[currentIdx].needsProgressSync = false
                }
            } catch {
                // Keep needsProgressSync = true to retry later
            }
        }
        saveManifest()
    }

    private func loadManifest() {
        guard let data = try? Data(contentsOf: manifestURL),
              let decoded = try? JSONDecoder().decode([OfflineMediaItem].self, from: data) else {
            items = []
            return
        }
        items = decoded.filter {
            FileManager.default.fileExists(atPath: folderURL.appendingPathComponent($0.localFilename).path)
        }
    }

    private func saveManifest() {
        guard let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: manifestURL, options: .atomic)
    }
}