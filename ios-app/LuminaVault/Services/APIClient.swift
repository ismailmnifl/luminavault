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

struct SyncDiskReconcileResponse: Codable {
    let verified: Bool?
    let reset: Bool?
    let removedMedia: Int
    let removedHistory: Int
    let remainingMedia: Int

    enum CodingKeys: String, CodingKey {
        case verified, reset
        case removedMedia = "removed_media"
        case removedHistory = "removed_history"
        case remainingMedia = "remaining_media"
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

    // MARK: - Health, Stats & Config
    func health() async throws -> HealthResponse {
        try await request("/api/health", timeout: 8)
    }

    func getStats() async throws -> LibraryStatsResponse {
        try await request("/api/stats", timeout: 20)
    }

    func drives() async throws -> DrivesResponse {
        try await request("/api/drives")
    }

    func getSyncConfig() async throws -> SyncConfig {
        try await request("/api/sync/config")
    }

    func saveSyncConfig(drive: String, folderName: String, storageTemplate: String? = nil) async throws -> SyncConfig {
        var dict: [String: String] = ["drive": drive, "folder_name": lvCleanLabel(folderName)]
        if let tmpl = storageTemplate, !tmpl.isEmpty {
            dict["storage_template"] = tmpl
        }
        let payload = try JSONEncoder().encode(dict)
        return try await request("/api/sync/config", method: "POST", body: payload)
    }

    // MARK: - Sync endpoints
    func verifySyncDisk(folderName: String? = nil, forceAll: Bool = true) async throws -> SyncDiskReconcileResponse {
        var dict: [String: Any] = ["force_all": forceAll]
        if let f = folderName, !f.isEmpty { dict["folder_name"] = f }
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/sync/verify-disk", method: "POST", body: data, timeout: 45)
    }

    func resetSyncState(folderName: String? = nil) async throws -> SyncDiskReconcileResponse {
        var dict: [String: Any] = [:]
        if let f = folderName, !f.isEmpty { dict["folder_name"] = f }
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/sync/reset", method: "POST", body: data, timeout: 45)
    }

    func reportPhone(
        total: Int,
        synced: Int?,
        pending: Int?,
        photosCount: Int? = nil,
        videosCount: Int? = nil,
        photosBytes: Int64? = nil,
        videosBytes: Int64? = nil,
        totalBytes: Int64? = nil,
        deviceTotalBytes: Int64? = nil,
        deviceFreeBytes: Int64? = nil
    ) async throws {
        let snap = ConfigMirror.shared.snapshot
        var dict: [String: Any] = [
            "device_name": snap.deviceName,
            "folder_name": snap.targetFolder,
            "phone_total": total
        ]
        if let synced = synced { dict["synced_count"] = synced }
        if let pending = pending { dict["pending_count"] = pending }
        if let photosCount = photosCount { dict["phone_photos_count"] = photosCount }
        if let videosCount = videosCount { dict["phone_videos_count"] = videosCount }
        if let photosBytes = photosBytes { dict["phone_photos_bytes"] = photosBytes }
        if let videosBytes = videosBytes { dict["phone_videos_bytes"] = videosBytes }
        if let totalBytes = totalBytes { dict["phone_total_bytes"] = totalBytes }
        if let deviceTotalBytes = deviceTotalBytes { dict["device_total_bytes"] = deviceTotalBytes }
        if let deviceFreeBytes = deviceFreeBytes { dict["device_free_bytes"] = deviceFreeBytes }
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

    func syncMetadata(items: [SyncMetadataItem]) async throws -> SyncMetadataResponse {
        let payload = try JSONEncoder().encode(["items": items])
        return try await request("/api/sync/sync-metadata", method: "POST", body: payload, timeout: 45)
    }

    func verifyBackedUp(items: [SyncCheckItem]) async throws -> VerifyBackedUpResponse {
        let payload = try JSONEncoder().encode(["items": items])
        return try await request("/api/sync/verify-backed-up", method: "POST", body: payload, timeout: 45)
    }

    func streamStatus(uploadId: String) async throws -> StreamStatusResponse {
        let enc = HeaderCoding.encode(uploadId)
        return try await request("/api/sync/stream-status?upload_id=\(enc)", timeout: 15)
    }

    func makeStreamUploadRequest(
        uploadId: String,
        filename: String,
        totalSize: Int64,
        offset: Int64,
        takenAt: String?,
        makePrivate: Bool = false,
        albums: [String] = [],
        isFavorite: Bool = false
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
        if !albums.isEmpty,
           let albumsData = try? JSONEncoder().encode(albums),
           let albumsJSON = String(data: albumsData, encoding: .utf8) {
            req.setValue(HeaderCoding.encode(albumsJSON), forHTTPHeaderField: "X-Albums")
        }
        if isFavorite {
            req.setValue("1", forHTTPHeaderField: "X-Is-Favorite")
        }
        return req
    }

    // MARK: - Media Library, Albums, Memories, Places, Trips, Stacks, Favorites, Archive, Trash & Duplicates
    func listSources() async throws -> SourcesResponse {
        let res: SourcesResponse = try await request("/api/sources")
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

    func listAlbums() async throws -> AlbumsResponse {
        try await request("/api/albums")
    }

    func createAlbum(name: String, isSmart: Bool = false, rules: [String: String] = [:]) async throws -> CreateAlbumResponse {
        var dict: [String: Any] = ["name": name, "is_smart": isSmart]
        if isSmart { dict["rules"] = rules }
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/albums", method: "POST", body: data)
    }

    func addAlbumItems(albumId: Int, mediaIds: [Int]) async throws {
        let data = try JSONEncoder().encode(["media_ids": mediaIds])
        try await requestVoid("/api/albums/\(albumId)/items", method: "POST", body: data)
    }

    func deleteAlbum(id: Int) async throws {
        try await requestVoid("/api/albums/\(id)", method: "DELETE")
    }

    func getAlbumMedia(id: Int) async throws -> AlbumMediaResponse {
        try await request("/api/albums/\(id)/media")
    }

    func listMemories(limit: Int = 30) async throws -> MemoriesResponse {
        try await request("/api/memories?limit=\(limit)")
    }

    func listPlaces(limit: Int = 500) async throws -> PlacesResponse {
        try await request("/api/places?limit=\(limit)")
    }

    func listTrips() async throws -> TripsResponse {
        try await request("/api/trips", timeout: 30)
    }

    func yearInReview(year: Int? = nil) async throws -> YearInReviewResponse {
        let path = year != nil ? "/api/year-in-review?year=\(year!)" : "/api/year-in-review"
        return try await request(path, timeout: 30)
    }

    func listDuplicates() async throws -> DuplicatesResponse {
        try await request("/api/media/duplicates", timeout: 45)
    }

    func listSimilar(maxDistance: Int = 8) async throws -> SimilarResponse {
        try await request("/api/media/similar?max_distance=\(maxDistance)", timeout: 45)
    }

    func rebuildStacks() async throws {
        try await requestVoid("/api/media/stacks/rebuild", method: "POST", body: Data("{}".utf8))
    }

    func bulkMetadata(
        ids: [Int],
        takenAt: String? = nil,
        latitude: Double? = nil,
        longitude: Double? = nil,
        locationName: String? = nil
    ) async throws {
        var dict: [String: Any] = ["ids": ids]
        if let takenAt, !takenAt.isEmpty { dict["taken_at"] = takenAt }
        if let latitude { dict["latitude"] = latitude }
        if let longitude { dict["longitude"] = longitude }
        if let locationName, !locationName.isEmpty { dict["location_name"] = locationName }
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/media/bulk-metadata", method: "POST", body: data)
    }

    func cleanupCategories(category: String = "screenshots", limit: Int = 250) async throws -> CleanupCategoriesResponse {
        let enc = HeaderCoding.encode(category)
        return try await request("/api/media/cleanup-categories?category=\(enc)&limit=\(limit)", timeout: 45)
    }

    func listMedia(
        mediaType: String = "all",
        sourceLabel: String? = nil,
        personId: Int? = nil,
        query: String? = nil,
        semantic: Bool = false,
        sort: MediaSort = .newest,
        view: String = "library",
        mediaIds: [Int]? = nil,
        profileId: Int? = nil,
        limit: Int = 120,
        offset: Int = 0
    ) async throws -> MediaListResponse {
        var comps = URLComponents()
        var items = [
            URLQueryItem(name: "media_type", value: mediaType),
            URLQueryItem(name: "sort", value: sort.apiValue),
            URLQueryItem(name: "view", value: view),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "offset", value: "\(offset)")
        ]
        if let s = sourceLabel, s != "All", !s.isEmpty {
            items.append(URLQueryItem(name: "source_label", value: s))
        }
        if let pid = personId {
            items.append(URLQueryItem(name: "person_id", value: "\(pid)"))
        }
        if let mids = mediaIds, !mids.isEmpty {
            items.append(URLQueryItem(name: "media_ids", value: mids.map(String.init).joined(separator: ",")))
        }
        if let profId = profileId, profId > 1 {
            items.append(URLQueryItem(name: "profile_id", value: "\(profId)"))
        }
        if let q = query, !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
            items.append(URLQueryItem(name: "semantic", value: semantic ? "true" : "false"))
        }
        comps.queryItems = items
        let qs = (comps.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try await request("/api/media?\(qs)")
    }

    func savePhotoEdit(mediaId: Int, edit: PhotoEditRequest) async throws -> PhotoEditResponse {
        let data = try JSONEncoder().encode(edit)
        return try await request("/api/media/\(mediaId)/edit", method: "POST", body: data)
    }

    func createShare(
        title: String,
        albumId: Int? = nil,
        mediaIds: [Int]? = nil,
        password: String? = nil,
        expiresHours: Int = 72,
        isPhotoRequest: Bool = false,
        targetFolder: String? = nil
    ) async throws -> ShareCreateResponse {
        var dict: [String: Any] = [
            "title": title,
            "expires_hours": expiresHours,
            "is_photo_request": isPhotoRequest
        ]
        if let albumId { dict["album_id"] = albumId }
        if let mediaIds, !mediaIds.isEmpty { dict["media_ids"] = mediaIds }
        if let password, !password.isEmpty { dict["password"] = password }
        if let targetFolder, !targetFolder.isEmpty { dict["target_folder"] = targetFolder }
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/shares", method: "POST", body: data)
    }

    func listShares() async throws -> SharesResponse {
        try await request("/api/shares")
    }

    func deleteShare(id: Int) async throws {
        try await requestVoid("/api/shares/\(id)", method: "DELETE")
    }

    func favoriteMedia(ids: [Int], favorite: Bool) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/media/favorite?favorite=\(favorite ? "true" : "false")", method: "POST", body: data)
    }

    func archiveMedia(ids: [Int], archived: Bool) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/media/archive?archived=\(archived ? "true" : "false")", method: "POST", body: data)
    }

    func trashMedia(ids: [Int]) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/media/trash", method: "POST", body: data)
    }

    func restoreMedia(ids: [Int]) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/media/restore", method: "POST", body: data)
    }

    func emptyTrash() async throws {
        try await requestVoid("/api/media/trash/empty", method: "POST")
    }

    func deleteMedia(ids: [Int], deleteFromDisk: Bool, vaultToken: String? = nil) async throws {
        let dict: [String: Any] = ["ids": ids, "delete_from_disk": deleteFromDisk]
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/media/delete", method: "POST", body: data, vaultToken: vaultToken)
    }

    func hideMediaItem(id: Int) async throws {
        try await requestVoid("/api/vault/media/\(id)/hide", method: "POST")
    }

    // MARK: - Family Profiles, Workflows & Excluded Folders
    func listProfiles() async throws -> ProfilesResponse {
        try await request("/api/profiles")
    }

    func createProfile(name: String, avatarColor: String = "#3B82F6") async throws -> CreateProfileResponse {
        let dict: [String: Any] = ["name": name, "avatar_color": avatarColor]
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/profiles", method: "POST", body: data)
    }

    func deleteProfile(id: Int) async throws {
        try await requestVoid("/api/profiles/\(id)", method: "DELETE")
    }

    func listWorkflows() async throws -> WorkflowsResponse {
        try await request("/api/workflows")
    }

    func createWorkflow(name: String, filenameContains: String, actionType: String) async throws {
        let dict: [String: Any] = [
            "name": name,
            "trigger_type": "on_index",
            "condition": ["filename_contains": filenameContains],
            "action": ["type": actionType]
        ]
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/workflows", method: "POST", body: data)
    }

    func deleteWorkflow(id: Int) async throws {
        try await requestVoid("/api/workflows/\(id)", method: "DELETE")
    }

    func listExcludedFolders() async throws -> ExcludedFoldersResponse {
        try await request("/api/excluded-folders")
    }

    func addExcludedFolder(path: String, label: String? = nil, createIfMissing: Bool = false) async throws {
        var dict: [String: Any] = ["path": path, "create_if_missing": createIfMissing]
        if let label, !label.isEmpty { dict["label"] = label }
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/excluded-folders", method: "POST", body: data)
    }

    func removeExcludedFolder(id: Int) async throws {
        try await requestVoid("/api/excluded-folders/\(id)", method: "DELETE")
    }

    // MARK: - Documents
    func listDocuments(
        category: String = "all",
        sourceLabel: String? = nil,
        query: String? = nil,
        sort: DocumentSort = .newest,
        view: String = "library",
        limit: Int = 200,
        offset: Int = 0
    ) async throws -> DocumentListResponse {
        var comps = URLComponents()
        var items = [
            URLQueryItem(name: "category", value: category),
            URLQueryItem(name: "sort", value: sort.rawValue),
            URLQueryItem(name: "view", value: view),
            URLQueryItem(name: "limit", value: "\(limit)"),
            URLQueryItem(name: "offset", value: "\(offset)")
        ]
        if let s = sourceLabel, s != "All", !s.isEmpty {
            items.append(URLQueryItem(name: "source_label", value: s))
        }
        if let q = query, !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
        }
        comps.queryItems = items
        let qs = (comps.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try await request("/api/documents?\(qs)")
    }

    func listDocumentSources() async throws -> SourcesResponse {
        try await request("/api/documents/sources")
    }

    func documentsStatus() async throws -> DocumentStatusResponse {
        try await request("/api/documents/status")
    }

    func getDocConfig() async throws -> DocConfigResponse {
        try await request("/api/documents/config")
    }

    func saveDocConfig(drive: String, folderName: String) async throws -> DocConfigResponse {
        let dict: [String: String] = ["drive": drive, "folder_name": folderName]
        let data = try JSONEncoder().encode(dict)
        return try await request("/api/documents/config", method: "POST", body: data)
    }

    func scourDocuments() async throws {
        try await requestVoid("/api/documents/scour", method: "POST", body: Data("{}".utf8))
    }

    func favoriteDocuments(ids: [Int], favorite: Bool) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/documents/favorite?favorite=\(favorite ? "true" : "false")", method: "POST", body: data)
    }

    func archiveDocuments(ids: [Int], archived: Bool) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/documents/archive?archived=\(archived ? "true" : "false")", method: "POST", body: data)
    }

    func trashDocuments(ids: [Int]) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/documents/trash", method: "POST", body: data)
    }

    func restoreDocuments(ids: [Int]) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/documents/restore", method: "POST", body: data)
    }

    func deleteDocuments(ids: [Int], deleteFromDisk: Bool) async throws {
        let dict: [String: Any] = ["ids": ids, "delete_from_disk": deleteFromDisk]
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/documents/delete", method: "POST", body: data)
    }

    func uploadDocument(fileURL: URL, folderName: String? = nil, drive: String? = nil) async throws {
        let base = try baseURL()
        guard let url = URL(string: "\(base)/api/documents/upload") else {
            throw APIError.invalidURL
        }
        let fileData = try Data(contentsOf: fileURL)
        let boundary = "Boundary-\(UUID().uuidString)"
        var body = Data()
        let filename = fileURL.lastPathComponent

        if let folderName, !folderName.isEmpty {
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            body.append("Content-Disposition: form-data; name=\"folder_name\"\r\n\r\n".data(using: .utf8)!)
            body.append("\(folderName)\r\n".data(using: .utf8)!)
        }

        if let drive, !drive.isEmpty {
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            body.append("Content-Disposition: form-data; name=\"drive\"\r\n\r\n".data(using: .utf8)!)
            body.append("\(drive)\r\n".data(using: .utf8)!)
        }

        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"files\"; filename=\"\(filename)\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: application/octet-stream\r\n\r\n".data(using: .utf8)!)
        body.append(fileData)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 300
        for (k, v) in authHeaders(contentType: "multipart/form-data; boundary=\(boundary)") {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = body

        let (_, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw APIError.serverError(code, "Document upload failed")
        }
    }

    // MARK: - People & AI
    func listPeople() async throws -> PeopleResponse {
        try await request("/api/people")
    }

    func reclusterPeople() async throws {
        try await requestVoid("/api/ai/recluster", method: "POST", body: Data("{}".utf8))
    }

    func renamePerson(id: Int, name: String) async throws {
        let data = try JSONEncoder().encode(["name": name])
        try await requestVoid("/api/people/\(id)", method: "PATCH", body: data)
    }

    func setPersonCover(personId: Int, mediaId: Int) async throws {
        let data = try JSONEncoder().encode(["media_id": mediaId])
        try await requestVoid("/api/people/\(personId)/cover", method: "PATCH", body: data)
    }

    func tagFace(personId: Int, mediaId: Int) async throws {
        let data = try JSONEncoder().encode(["media_id": mediaId])
        try await requestVoid("/api/people/\(personId)/tag-face", method: "POST", body: data)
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

    func removePeopleClusters(ids: [Int]) async throws {
        let data = try JSONEncoder().encode(["ids": ids])
        try await requestVoid("/api/people/remove-clusters", method: "POST", body: data)
    }

    // MARK: - Watch (Movies, Series, Anime, SyncPlay)
    func listMovies(query: String = "", profileId: Int? = nil) async throws -> MoviesResponse {
        var comps = URLComponents()
        var items: [URLQueryItem] = []
        if !query.isEmpty {
            items.append(URLQueryItem(name: "q", value: query))
        }
        if let profId = profileId, profId > 1 {
            items.append(URLQueryItem(name: "profile_id", value: "\(profId)"))
        }
        comps.queryItems = items.isEmpty ? nil : items
        let qs = comps.percentEncodedQuery ?? ""
        let path = qs.isEmpty ? "/api/movies" : "/api/movies?\(qs)"
        return try await request(path)
    }

    func getMovieTracks(movieId: Int) async throws -> MovieTracksResponse {
        try await request("/api/movies/\(movieId)/tracks")
    }

    func setMovieIntro(movieId: Int, introStart: Double, introEnd: Double) async throws {
        let dict: [String: Any] = ["intro_start": introStart, "intro_end": introEnd]
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/movies/\(movieId)/intro", method: "POST", body: data)
    }

    func setMovieKind(movieId: Int, kind: String) async throws {
        let data = try JSONEncoder().encode(["media_kind": kind])
        try await requestVoid("/api/movies/\(movieId)/kind", method: "POST", body: data)
    }

    func excludeMovieFolder(movieId: Int) async throws {
        let data = try JSONEncoder().encode(["movie_id": movieId])
        try await requestVoid("/api/movies/exclude-folder", method: "POST", body: data)
    }

    func saveMovieProgress(movieId: Int, progress: Double, duration: Double, completed: Bool? = nil, profileId: Int? = nil) async throws {
        var dict: [String: Any] = ["progress": progress, "duration": duration]
        if let c = completed { dict["completed"] = c }
        if let profId = profileId, profId > 1 { dict["profile_id"] = profId }
        let data = try JSONSerialization.data(withJSONObject: dict)
        try await requestVoid("/api/movies/\(movieId)/progress", method: "POST", body: data)
    }

    func createSyncPlay(movieId: Int, hostName: String = "iPhone") async throws -> SyncPlayRoom {
        let data = try JSONSerialization.data(withJSONObject: ["movie_id": movieId, "host_name": hostName])
        return try await request("/api/syncplay/room", method: "POST", body: data)
    }

    func getSyncPlay(code: String, participant: String = "iPhone") async throws -> SyncPlayRoom {
        let encCode = HeaderCoding.encode(code)
        let encPart = HeaderCoding.encode(participant)
        return try await request("/api/syncplay/room/\(encCode)?participant=\(encPart)")
    }

    func updateSyncPlay(code: String, playing: Bool, position: Double, participant: String = "iPhone") async throws -> SyncPlayRoom {
        let encCode = HeaderCoding.encode(code)
        let dict: [String: Any] = ["playing": playing, "position": position, "participant": participant]
        let data = try JSONSerialization.data(withJSONObject: dict)
        return try await request("/api/syncplay/room/\(encCode)", method: "POST", body: data)
    }

    func startHLS(
        movieId: Int,
        startAt: Double,
        mode: String = "auto",
        quality: String = "original",
        audioTrack: Int = 0,
        toneMap: Bool = false
    ) async throws -> HLSStartResponse {
        let path = "/api/movies/\(movieId)/hls?t=\(Int(max(0, startAt)))&mode=\(mode)&quality=\(quality)&audio_track=\(audioTrack)&tone_map=\(toneMap ? "true" : "false")"
        return try await request(path, method: "POST", timeout: 90)
    }

    func stopHLS(playlistUrl: String) async {
        let cleanPath = URL(string: playlistUrl)?.path ?? playlistUrl
        let parts = cleanPath.split(separator: "/").map(String.init)
        guard let hlsIdx = parts.firstIndex(of: "hls"), hlsIdx + 1 < parts.count else { return }
        let sessionId = parts[hlsIdx + 1]
        guard !sessionId.isEmpty else { return }
        try? await requestVoid("/api/hls/\(sessionId)", method: "DELETE")
    }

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

    func setDecoyPin(decoyPin: String?, currentPin: String) async throws {
        var dict: [String: String] = ["current_pin": currentPin]
        if let d = decoyPin, !d.isEmpty { dict["decoy_pin"] = d }
        let data = try JSONEncoder().encode(dict)
        try await requestVoid("/api/vault/decoy-pin", method: "POST", body: data)
    }

    func setVaultEncryption(enabled: Bool) async throws {
        let data = try JSONSerialization.data(withJSONObject: ["enabled": enabled])
        try await requestVoid("/api/vault/encryption", method: "POST", body: data)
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

    // MARK: - Downloads (save to iPhone Photos / open docs)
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