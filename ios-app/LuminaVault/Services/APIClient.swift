import Foundation
import SwiftUI
import UIKit

enum APIError: LocalizedError {
    case notConfigured
    case invalidURL
    case serverError(Int, String)
    case decodingError(String)

    var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "PC URL is not configured. Scan your PC QR code in Settings."
        case .invalidURL:
            return "Invalid server URL."
        case .serverError(let code, let msg):
            return "Server (\(code)): \(msg)"
        case .decodingError(let msg):
            return "Response error: \(msg)"
        }
    }
}

/// HTTP headers can only carry plain ASCII. Names like "Ali’s iPhone" or files
/// with accents are percent-encoded here and decoded again by the PC server.
enum HeaderCoding {
    private static let unreserved = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
    )

    static func encode(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: unreserved) ?? ""
    }
}

final class APIClient: @unchecked Sendable {
    static let shared = APIClient()

    /// Normal requests + thumbnails (thumbnails are cached on disk).
    private let session: URLSession
    /// Private Vault requests: never cached on disk.
    private let privateSession: URLSession
    /// Big downloads (saving videos to the iPhone).
    private let downloadSession: URLSession
    private let decoder = JSONDecoder()

    private init() {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 300
        // Fail fast when the PC is unreachable so the app can show "PC Offline"
        cfg.waitsForConnectivity = false
        cfg.urlCache = URLCache(
            memoryCapacity: 40 * 1024 * 1024,
            diskCapacity: 400 * 1024 * 1024
        )
        cfg.requestCachePolicy = .useProtocolCachePolicy
        self.session = URLSession(configuration: cfg)

        let pcfg = URLSessionConfiguration.ephemeral
        pcfg.timeoutIntervalForRequest = 30
        pcfg.timeoutIntervalForResource = 300
        pcfg.waitsForConnectivity = false
        pcfg.urlCache = nil
        self.privateSession = URLSession(configuration: pcfg)

        let dcfg = URLSessionConfiguration.default
        dcfg.timeoutIntervalForRequest = 60
        dcfg.timeoutIntervalForResource = 3600
        dcfg.waitsForConnectivity = false
        dcfg.urlCache = nil
        self.downloadSession = URLSession(configuration: dcfg)
    }

    // MARK: - Base URL, headers, URLs
    func baseURL() throws -> String {
        let base = ConfigMirror.shared.snapshot.pcUrl
        guard !base.isEmpty else { throw APIError.notConfigured }
        return base
    }

    func authHeaders(vaultToken: String? = nil, contentType: String? = "application/json") -> [String: String] {
        let snap = ConfigMirror.shared.snapshot
        var headers: [String: String] = [
            "X-Client-Device": HeaderCoding.encode(snap.deviceName)
        ]
        if !snap.apiKey.isEmpty {
            headers["X-API-Key"] = snap.apiKey
        }
        if let vt = vaultToken, !vt.isEmpty {
            headers["X-Vault-Token"] = vt
        }
        if let ct = contentType {
            headers["Content-Type"] = ct
        }
        return headers
    }

    func fullURL(for pathOrURL: String) -> URL? {
        if pathOrURL.hasPrefix("http://") || pathOrURL.hasPrefix("https://") {
            return URL(string: pathOrURL)
        }
        let base = ConfigMirror.shared.snapshot.pcUrl
        guard !base.isEmpty else { return nil }
        let joined = "\(base)\(pathOrURL)"
        if let url = URL(string: joined) { return url }
        if let escaped = joined.addingPercentEncoding(withAllowedCharacters: CharacterSet.urlQueryAllowed.union(.urlPathAllowed)) {
            return URL(string: escaped)
        }
        return nil
    }

    /// URL that also carries the pairing key (and vault token) in the query string.
    /// Needed by AVPlayer / HLS, which cannot always send custom headers.
    func authenticatedURL(for pathOrURL: String, vaultToken: String? = nil) -> URL? {
        guard let url = fullURL(for: pathOrURL),
              var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        var items = comps.queryItems ?? []
        let key = ConfigMirror.shared.snapshot.apiKey
        if !key.isEmpty && !items.contains(where: { $0.name == "key" }) {
            items.append(URLQueryItem(name: "key", value: key))
        }
        if let vt = vaultToken, !vt.isEmpty {
            items.removeAll { $0.name == "token" }
            items.append(URLQueryItem(name: "token", value: vt))
        }
        comps.queryItems = items.isEmpty ? nil : items
        return comps.url
    }

    // MARK: - Core request helpers
    @discardableResult
    private func send(
        _ path: String,
        method: String,
        body: Data?,
        vaultToken: String?,
        timeout: TimeInterval
    ) async throws -> Data {
        let base = try baseURL()
        guard let url = URL(string: "\(base)\(path)") else {
            throw APIError.invalidURL
        }

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = timeout
        // API answers must always be fresh
        req.cachePolicy = .reloadIgnoringLocalCacheData
        let headers = authHeaders(vaultToken: vaultToken, contentType: body != nil ? "application/json" : nil)
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = body

        let activeSession = (vaultToken != nil) ? privateSession : session
        let (data, response) = try await activeSession.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw APIError.serverError(0, "Invalid response")
        }
        guard (200...299).contains(http.statusCode) else {
            var detail = HTTPURLResponse.localizedString(forStatusCode: http.statusCode)
            if let errDict = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let msg = errDict["detail"] as? String {
                detail = msg
            }
            throw APIError.serverError(http.statusCode, detail)
        }
        return data
    }

    func request<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: Data? = nil,
        vaultToken: String? = nil,
        timeout: TimeInterval = 30
    ) async throws -> T {
        let data = try await send(path, method: method, body: body, vaultToken: vaultToken, timeout: timeout)
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            throw APIError.decodingError(error.localizedDescription)
        }
    }

    func requestVoid(
        _ path: String,
        method: String = "POST",
        body: Data? = nil,
        vaultToken: String? = nil
    ) async throws {
        try await send(path, method: method, body: body, vaultToken: vaultToken, timeout: 30)
    }

    // MARK: - Health & Config
    func health() async throws -> HealthResponse {
        try await request("/api/health", timeout: 8)
    }

    func drives() async throws -> DrivesResponse {
        try await request("/api/drives")
    }

    func getSyncConfig() async throws -> SyncConfig {
        try await request("/api/sync/config")
    }

    func saveSyncConfig(drive: String, folderName: String) async throws -> SyncConfig {
        let payload = try JSONEncoder().encode(["drive": drive, "folder_name": lvCleanLabel(folderName)])
        return try await request("/api/sync/config", method: "POST", body: payload)
    }

    // MARK: - Sync endpoints
    /// Tells the PC the exact numbers measured on the iPhone so both screens agree.
    func reportPhone(total: Int, synced: Int?, pending: Int?) async throws {
        let snap = ConfigMirror.shared.snapshot
        var dict: [String: Any] = [
            "device_name": snap.deviceName,
            "folder_name": snap.targetFolder,
            "phone_total": total
        ]
        if let synced = synced { dict["synced_count"] = synced }
        if let pending = pending { dict["pending_count"] = pending }
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/sync/phone-report", method: "POST", body: data)
    }

    func getSyncedNames(folderName: String? = nil) async throws -> SyncedNamesResponse {
        var path = "/api/sync/synced-names"
        if let f = folderName, let encoded = f.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            path += "?folder_name=\(encoded)"
        }
        return try await request(path, timeout: 20)
    }

    func syncCheck(items: [SyncCheckItem]) async throws -> SyncCheckResponse {
        let payload = try JSONEncoder().encode(["items": items])
        return try await request("/api/sync/check", method: "POST", body: payload, timeout: 25)
    }

    func verifyBackedUp(items: [SyncCheckItem]) async throws -> VerifyBackedUpResponse {
        let payload = try JSONEncoder().encode(["items": items])
        return try await request("/api/sync/verify-backed-up", method: "POST", body: payload, timeout: 45)
    }

    /// How many bytes of an interrupted upload the PC already holds (for resuming).
    func streamStatus(uploadId: String) async throws -> StreamStatusResponse {
        let enc = HeaderCoding.encode(uploadId)
        return try await request("/api/sync/stream-status?upload_id=\(enc)", timeout: 15)
    }

    /// Builds the request used by the background uploader (see BackgroundUploader.swift).
    /// The body is NOT included here: the background session streams it from a file.
    func makeStreamUploadRequest(
        uploadId: String,
        filename: String,
        totalSize: Int64,
        offset: Int64,
        takenAt: String?,
        makePrivate: Bool = false
    ) throws -> URLRequest {
        let base = try baseURL()
        guard let url = URL(string: "\(base)/api/sync/stream") else {
            throw APIError.invalidURL
        }
        let snap = ConfigMirror.shared.snapshot

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 600
        for (k, v) in authHeaders(contentType: "application/octet-stream") {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.setValue(HeaderCoding.encode(uploadId), forHTTPHeaderField: "X-Upload-Id")
        req.setValue(HeaderCoding.encode(filename), forHTTPHeaderField: "X-Filename")
        req.setValue("\(totalSize)", forHTTPHeaderField: "X-Total-Size")
        req.setValue("\(offset)", forHTTPHeaderField: "X-Offset")
        if !snap.targetDrive.isEmpty {
            req.setValue(HeaderCoding.encode(snap.targetDrive), forHTTPHeaderField: "X-Drive")
        }
        if !snap.targetFolder.isEmpty {
            req.setValue(HeaderCoding.encode(snap.targetFolder), forHTTPHeaderField: "X-Folder-Name")
        }
        if let takenAt = takenAt, !takenAt.isEmpty {
            req.setValue(takenAt, forHTTPHeaderField: "X-Taken-At")
        }
        if makePrivate {
            req.setValue("1", forHTTPHeaderField: "X-Make-Private")
        }
        return req
    }

    // MARK: - Media Library, Memories, Places & Duplicates
    func listSources() async throws -> SourcesResponse {
        let res: SourcesResponse = try await request("/api/sources")
        // Safety net: merge any "iPhone+17+Pro+Max" style duplicates
        var merged: [String: Int] = [:]
        var order: [String] = []
        for src in res.sources {
            let clean = lvCleanLabel(src.sourceLabel)
            if merged[clean] == nil { order.append(clean) }
            merged[clean, default: 0] += src.count
        }
        let list = order.map { SourceFolder(sourceLabel: $0, count: merged[$0] ?? 0) }
            .sorted { $0.count > $1.count }
        return SourcesResponse(sources: list)
    }

    func listMemories(limit: Int = 30) async throws -> MemoriesResponse {
        try await request("/api/memories?limit=\(limit)")
    }

    func listPlaces(limit: Int = 500) async throws -> PlacesResponse {
        try await request("/api/places?limit=\(limit)")
    }

    func listDuplicates() async throws -> DuplicatesResponse {
        try await request("/api/media/duplicates", timeout: 45)
    }

    func listMedia(
        mediaType: String = "all",
        sourceLabel: String? = nil,
        personId: Int? = nil,
        query: String? = nil,
        semantic: Bool = false,
        sort: MediaSort = .newest,
        limit: Int = 120,
        offset: Int = 0
    ) async throws -> MediaListResponse {
        var comps = URLComponents()
        var items = [
            URLQueryItem(name: "media_type", value: mediaType),
            URLQueryItem(name: "sort", value: sort.apiValue),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "offset", value: "\(offset)")
        ]
        if let s = sourceLabel, s != "All", !s.isEmpty {
            items.append(URLQueryItem(name: "source_label", value: s))
        }
        if let pid = personId {
            items.append(URLQueryItem(name: "person_id", value: "\(pid)"))
        }
        if let q = query, !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
            items.append(URLQueryItem(name: "semantic", value: semantic ? "true" : "false"))
        }
        comps.queryItems = items
        // "+" must be sent as %2B or the server reads it as a space
        let qs = (comps.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try await request("/api/media?\(qs)")
    }

    func deleteMedia(ids: [Int], deleteFromDisk: Bool) async throws {
        let dict: [String: Any] = ["ids": ids, "delete_from_disk": deleteFromDisk]
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/media/delete", method: "POST", body: data)
    }

    func hideMediaItem(id: Int) async throws {
        try await requestVoid("/api/vault/media/\(id)/hide", method: "POST")
    }

    // MARK: - People
    func listPeople() async throws -> PeopleResponse {
        try await request("/api/people")
    }

    func renamePerson(id: Int, name: String) async throws {
        let data = try JSONEncoder().encode(["name": name])
        try await requestVoid("/api/people/\(id)", method: "PATCH", body: data)
    }

    func mergePeople(sourceId: Int, targetId: Int) async throws {
        let data = try JSONEncoder().encode(["source_id": sourceId, "target_id": targetId])
        try await requestVoid("/api/people/merge", method: "POST", body: data)
    }

    func deletePersonMedia(id: Int, deleteFromDisk: Bool) async throws {
        try await requestVoid(
            "/api/people/\(id)/delete-media?delete_from_disk=\(deleteFromDisk ? "true" : "false")",
            method: "POST"
        )
    }

    // MARK: - Watch (Movies, Series, Anime)
    func listMovies(query: String = "") async throws -> MoviesResponse {
        var path = "/api/movies"
        if !query.isEmpty, let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            path += "?q=\(encoded)"
        }
        return try await request(path)
    }

    func setMovieKind(movieId: Int, kind: String) async throws {
        let data = try JSONEncoder().encode(["media_kind": kind])
        try await requestVoid("/api/movies/\(movieId)/kind", method: "POST", body: data)
    }

    func excludeMovieFolder(movieId: Int) async throws {
        let data = try JSONEncoder().encode(["movie_id": movieId])
        try await requestVoid("/api/movies/exclude-folder", method: "POST", body: data)
    }

    func saveMovieProgress(movieId: Int, progress: Double, duration: Double, completed: Bool? = nil) async throws {
        var dict: [String: Any] = ["progress": progress, "duration": duration]
        if let c = completed { dict["completed"] = c }
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/movies/\(movieId)/progress", method: "POST", body: data)
    }

    /// Asks the PC to convert a movie into iPhone-friendly HLS and returns the playlist URL.
    func startHLS(movieId: Int, startAt: Double) async throws -> HLSStartResponse {
        try await request("/api/movies/\(movieId)/hls?t=\(Int(max(0, startAt)))", method: "POST", timeout: 90)
    }

    /// Stops an active FFmpeg HLS transcode session on the PC immediately.
    func stopHLS(playlistUrl: String) async {
        let cleanPath = URL(string: playlistUrl)?.path ?? playlistUrl
        let parts = cleanPath.split(separator: "/").map(String.init)
        guard let hlsIdx = parts.firstIndex(of: "hls"), hlsIdx + 1 < parts.count else { return }
        let sessionId = parts[hlsIdx + 1]
        guard !sessionId.isEmpty else { return }
        try? await requestVoid("/api/hls/\(sessionId)", method: "DELETE")
    }

    /// Fetches WebVTT subtitle text for a movie/episode.
    func fetchSubtitles(pathOrURL: String) async -> String? {
        guard let url = fullURL(for: pathOrURL) else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        for (k, v) in authHeaders(contentType: nil) {
            req.setValue(v, forHTTPHeaderField: k)
        }
        do {
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                return nil
            }
            return String(data: data, encoding: .utf8)
        } catch {
            return nil
        }
    }

    // MARK: - Private Vault
    func vaultStatus(token: String?) async throws -> VaultStatus {
        try await request("/api/vault/status", vaultToken: token)
    }

    func setVaultPin(newPin: String, currentPin: String? = nil) async throws {
        var dict: [String: String] = ["new_pin": newPin]
        if let c = currentPin { dict["current_pin"] = c }
        let data = try JSONEncoder().encode(dict)
        try await requestVoid("/api/vault/pin", method: "POST", body: data)
    }

    func unlockVault(pin: String) async throws -> VaultUnlockResponse {
        let data = try JSONEncoder().encode(["pin": pin])
        return try await request("/api/vault/unlock", method: "POST", body: data)
    }

    func lockVault(token: String?) async throws {
        try await requestVoid("/api/vault/lock", method: "POST", vaultToken: token)
        ImageMemoryCache.shared.purgePrivate()
    }

    func listVaultItems(token: String) async throws -> VaultItemsResponse {
        try await request("/api/vault/items", vaultToken: token)
    }

    func reviewVaultItem(id: Int, decision: String, token: String) async throws {
        let data = try JSONEncoder().encode(["decision": decision])
        try await requestVoid("/api/vault/review/\(id)", method: "POST", body: data, vaultToken: token)
    }

    // MARK: - Downloads (save to iPhone Photos)
    /// Downloads a file from the PC into a temporary file with the given extension.
    func downloadToTemp(pathOrURL: String, vaultToken: String? = nil, fileExtension: String) async throws -> URL {
        guard let url = authenticatedURL(for: pathOrURL, vaultToken: vaultToken) else {
            throw APIError.invalidURL
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 600
        for (k, v) in authHeaders(vaultToken: vaultToken, contentType: nil) {
            req.setValue(v, forHTTPHeaderField: k)
        }
        let (tmp, response) = try await downloadSession.download(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw APIError.serverError(code, "Download failed")
        }
        let ext = fileExtension.isEmpty ? "dat" : fileExtension
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }

    // MARK: - Authenticated image loader
    func loadImage(pathOrURL: String, vaultToken: String? = nil) async -> UIImage? {
        let isPrivate = vaultToken != nil
        if let cached = ImageMemoryCache.shared.get(forKey: pathOrURL, isPrivate: isPrivate) {
            return cached
        }
        guard let url = fullURL(for: pathOrURL) else { return nil }
        var req = URLRequest(url: url)
        for (k, v) in authHeaders(vaultToken: vaultToken, contentType: nil) {
            req.setValue(v, forHTTPHeaderField: k)
        }
        do {
            let activeSession = isPrivate ? privateSession : session
            let (data, response) = try await activeSession.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let img = UIImage(data: data) else {
                return nil
            }
            ImageMemoryCache.shared.set(img, forKey: pathOrURL, isPrivate: isPrivate)
            return img
        } catch {
            return nil
        }
    }
}

// MARK: - Image cache
final class ImageMemoryCache {
    static let shared = ImageMemoryCache()

    private let publicCache = NSCache<NSString, UIImage>()
    /// Private Vault pictures live in their own cache so they can be wiped on lock.
    private let vaultCache = NSCache<NSString, UIImage>()

    private init() {
        publicCache.countLimit = 600
        publicCache.totalCostLimit = 150 * 1024 * 1024
        vaultCache.countLimit = 200
        vaultCache.totalCostLimit = 60 * 1024 * 1024
    }

    private func cost(of image: UIImage) -> Int {
        let w = image.size.width * image.scale
        let h = image.size.height * image.scale
        return Int(w * h * 4)
    }

    func get(forKey key: String, isPrivate: Bool = false) -> UIImage? {
        (isPrivate ? vaultCache : publicCache).object(forKey: key as NSString)
    }

    func set(_ image: UIImage, forKey key: String, isPrivate: Bool = false) {
        (isPrivate ? vaultCache : publicCache).setObject(image, forKey: key as NSString, cost: cost(of: image))
    }

    func purgePrivate() {
        vaultCache.removeAllObjects()
    }
}

// MARK: - Layout-safe authenticated image
/// Always fills exactly the frame it is given and clips anything that sticks out.
struct AuthAsyncImage: View {
    let pathOrURL: String?
    var vaultToken: String? = nil
    var contentMode: ContentMode = .fill

    @State private var image: UIImage?
    @State private var failed = false

    init(pathOrURL: String?, vaultToken: String? = nil, contentMode: ContentMode = .fill) {
        self.pathOrURL = pathOrURL
        self.vaultToken = vaultToken
        self.contentMode = contentMode
        if let path = pathOrURL, !path.isEmpty {
            _image = State(initialValue: ImageMemoryCache.shared.get(forKey: path, isPrivate: vaultToken != nil))
        } else {
            _image = State(initialValue: nil)
        }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let image = image {
                    Image(uiImage: image)
                        .resizable()
                        .aspectRatio(contentMode: contentMode)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                } else {
                    Rectangle()
                        .fill(Color.lvSurface)
                        .overlay(
                            Group {
                                if failed {
                                    Image(systemName: "photo")
                                        .font(.system(size: 18))
                                        .foregroundStyle(Color.lvMuted.opacity(0.6))
                                } else {
                                    ProgressView()
                                        .scaleEffect(0.7)
                                }
                            }
                        )
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipped()
        }
        .task(id: pathOrURL) {
            guard let path = pathOrURL, !path.isEmpty else { return }
            failed = false
            if let loaded = await APIClient.shared.loadImage(pathOrURL: path, vaultToken: vaultToken) {
                image = loaded
            } else if image == nil {
                failed = true
            }
        }
    }
}