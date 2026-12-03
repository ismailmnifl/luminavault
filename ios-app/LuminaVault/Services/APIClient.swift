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

final class APIClient {
    static let shared = APIClient()

    private let session: URLSession
    private let decoder: JSONDecoder

    private init() {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 300
        cfg.waitsForConnectivity = true
        self.session = URLSession(configuration: cfg)
        self.decoder = JSONDecoder()
    }

    @MainActor
    func baseURL() throws -> String {
        let base = AppConfig.shared.pcUrl
        guard !base.isEmpty else { throw APIError.notConfigured }
        return base
    }

    @MainActor
    func authHeaders(vaultToken: String? = nil, contentType: String? = "application/json") -> [String: String] {
        var headers: [String: String] = [
            "X-Client-Device": AppConfig.shared.deviceName
        ]
        let key = AppConfig.shared.apiKey
        if !key.isEmpty {
            headers["X-API-Key"] = key
        }
        if let vt = vaultToken, !vt.isEmpty {
            headers["X-Vault-Token"] = vt
        }
        if let ct = contentType {
            headers["Content-Type"] = ct
        }
        return headers
    }

    @MainActor
    func fullURL(for pathOrURL: String) -> URL? {
        if pathOrURL.hasPrefix("http://") || pathOrURL.hasPrefix("https://") {
            return URL(string: pathOrURL)
        }
        let base = AppConfig.shared.pcUrl
        guard !base.isEmpty else { return nil }
        return URL(string: "\(base)\(pathOrURL)")
    }

    @MainActor
    func authenticatedURL(for pathOrURL: String, vaultToken: String? = nil) -> URL? {
        guard let url = fullURL(for: pathOrURL),
              var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        var items = comps.queryItems ?? []
        let key = AppConfig.shared.apiKey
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

    func request<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: Data? = nil,
        vaultToken: String? = nil,
        timeout: TimeInterval = 30
    ) async throws -> T {
        let base = try await baseURL()
        guard let url = URL(string: "\(base)\(path)") else {
            throw APIError.invalidURL
        }

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = timeout
        let headers = await authHeaders(vaultToken: vaultToken, contentType: body != nil ? "application/json" : nil)
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = body

        let (data, response) = try await session.data(for: req)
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
        let base = try await baseURL()
        guard let url = URL(string: "\(base)\(path)") else {
            throw APIError.invalidURL
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        let headers = await authHeaders(vaultToken: vaultToken, contentType: body != nil ? "application/json" : nil)
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = body
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let msg = String(data: data, encoding: .utf8) ?? "Request failed"
            throw APIError.serverError(code, msg)
        }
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
        let payload = try JSONEncoder().encode(["drive": drive, "folder_name": folderName])
        return try await request("/api/sync/config", method: "POST", body: payload)
    }

    // MARK: - Sync Endpoints
    func reportPhoneTotal(_ total: Int) async throws {
        let cfg = await MainActor.run { (AppConfig.shared.deviceName, AppConfig.shared.targetFolder) }
        let dict: [String: Any] = [
            "device_name": cfg.0,
            "folder_name": cfg.1,
            "phone_total": total
        ]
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

    func uploadFileRaw(fileURL: URL, filename: String, takenAt: String? = nil) async throws {
        let base = try await baseURL()
        guard let url = URL(string: "\(base)/api/sync/upload") else {
            throw APIError.invalidURL
        }

        let cfg = await MainActor.run { (AppConfig.shared.targetDrive, AppConfig.shared.targetFolder) }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 120
        let headers = await authHeaders(contentType: "application/octet-stream")
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.setValue(filename, forHTTPHeaderField: "X-Filename")
        if !cfg.0.isEmpty {
            req.setValue(cfg.0, forHTTPHeaderField: "X-Drive")
        }
        if !cfg.1.isEmpty {
            req.setValue(cfg.1, forHTTPHeaderField: "X-Folder-Name")
        }
        if let takenAt = takenAt, !takenAt.isEmpty {
            req.setValue(takenAt, forHTTPHeaderField: "X-Taken-At")
        }

        let (data, response) = try await session.upload(for: req, fromFile: fileURL)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let msg = String(data: data, encoding: .utf8) ?? "Upload failed"
            throw APIError.serverError(code, msg)
        }
    }

    func uploadFileChunked(
        fileURL: URL,
        filename: String,
        takenAt: String?,
        onProgress: @escaping @Sendable (Double) -> Void
    ) async throws {
        let base = try await baseURL()
        let attrs = try FileManager.default.attributesOfItem(atPath: fileURL.path)
        let fileSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
        let chunkSize = 10 * 1024 * 1024 // 10 MB
        let totalChunks = max(1, Int(ceil(Double(fileSize) / Double(chunkSize))))

        let cfg = await MainActor.run { (AppConfig.shared.targetDrive, AppConfig.shared.targetFolder, AppConfig.shared.deviceName) }

        // 1. Init chunk session
        let initFields: [String: String] = [
            "filename": filename,
            "total_chunks": "\(totalChunks)",
            "drive": cfg.0,
            "folder_name": cfg.1
        ]
        let initData = try await sendMultipart(urlString: "\(base)/api/sync/chunk/init", fields: initFields)
        guard let json = try? JSONSerialization.jsonObject(with: initData) as? [String: Any],
              let uploadId = json["upload_id"] as? String else {
            throw APIError.decodingError("Missing upload_id")
        }

        // 2. Stream 10 MB slices from disk (minimal RAM usage)
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }

        for idx in 0..<totalChunks {
            try Task.checkCancellation()
            guard let chunkData = try handle.read(upToCount: chunkSize), !chunkData.isEmpty else {
                break
            }
            _ = try await sendMultipart(
                urlString: "\(base)/api/sync/chunk/part",
                fields: ["upload_id": uploadId, "chunk_index": "\(idx)"],
                fileFieldName: "chunk",
                fileName: "part_\(idx)",
                fileData: chunkData
            )
            onProgress(Double(idx + 1) / Double(totalChunks) * 0.95)
        }

        // 3. Complete
        var doneFields: [String: String] = [
            "upload_id": uploadId,
            "device_name": cfg.2
        ]
        if let takenAt = takenAt, !takenAt.isEmpty {
            doneFields["taken_at"] = takenAt
        }
        _ = try await sendMultipart(urlString: "\(base)/api/sync/chunk/complete", fields: doneFields)
        onProgress(1.0)
    }

    private func sendMultipart(
        urlString: String,
        fields: [String: String],
        fileFieldName: String? = nil,
        fileName: String? = nil,
        fileData: Data? = nil
    ) async throws -> Data {
        guard let url = URL(string: urlString) else { throw APIError.invalidURL }
        let boundary = "Boundary-\(UUID().uuidString)"

        var body = Data()
        for (key, value) in fields {
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            body.append("Content-Disposition: form-data; name=\"\(key)\"\r\n\r\n".data(using: .utf8)!)
            body.append("\(value)\r\n".data(using: .utf8)!)
        }

        if let fField = fileFieldName, let fName = fileName, let fData = fileData {
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            body.append("Content-Disposition: form-data; name=\"\(fField)\"; filename=\"\(fName)\"\r\n".data(using: .utf8)!)
            body.append("Content-Type: application/octet-stream\r\n\r\n".data(using: .utf8)!)
            body.append(fData)
            body.append("\r\n".data(using: .utf8)!)
        }
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 180
        let headers = await authHeaders(contentType: "multipart/form-data; boundary=\(boundary)")
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        req.httpBody = body

        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let msg = String(data: data, encoding: .utf8) ?? "Multipart error"
            throw APIError.serverError(code, msg)
        }
        return data
    }

    // MARK: - Media Library
    func listSources() async throws -> SourcesResponse {
        try await request("/api/sources")
    }

    func listMedia(
        mediaType: String = "all",
        sourceLabel: String? = nil,
        personId: Int? = nil,
        query: String? = nil,
        semantic: Bool = false,
        limit: Int = 120,
        offset: Int = 0
    ) async throws -> MediaListResponse {
        var comps = URLComponents()
        var items = [
            URLQueryItem(name: "media_type", value: mediaType),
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
        let qs = comps.percentEncodedQuery ?? ""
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
    }

    func listVaultItems(token: String) async throws -> VaultItemsResponse {
        try await request("/api/vault/items", vaultToken: token)
    }

    func reviewVaultItem(id: Int, decision: String, token: String) async throws {
        let data = try JSONEncoder().encode(["decision": decision])
        try await requestVoid("/api/vault/review/\(id)", method: "POST", body: data, vaultToken: token)
    }

    // MARK: - Authenticated Image Loader
    func loadImage(pathOrURL: String, vaultToken: String? = nil) async -> UIImage? {
        if let cached = ImageMemoryCache.shared.get(forKey: pathOrURL) {
            return cached
        }
        guard let url = await fullURL(for: pathOrURL) else { return nil }
        var req = URLRequest(url: url)
        let headers = await authHeaders(vaultToken: vaultToken, contentType: nil)
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        do {
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let img = UIImage(data: data) else {
                return nil
            }
            ImageMemoryCache.shared.set(img, forKey: pathOrURL)
            return img
        } catch {
            return nil
        }
    }
}

final class ImageMemoryCache {
    static let shared = ImageMemoryCache()
    private let cache = NSCache<NSString, UIImage>()

    private init() {
        cache.countLimit = 400
        cache.totalCostLimit = 120 * 1024 * 1024
    }

    func get(forKey key: String) -> UIImage? {
        cache.object(forKey: key as NSString)
    }

    func set(_ image: UIImage, forKey key: String) {
        cache.setObject(image, forKey: key as NSString)
    }
}

struct AuthAsyncImage: View {
    let pathOrURL: String?
    var vaultToken: String? = nil
    var contentMode: ContentMode = .fill

    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image = image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: contentMode)
            } else {
                Rectangle()
                    .fill(Color.white.opacity(0.05))
                    .overlay(
                        ProgressView()
                            .tint(.white.opacity(0.3))
                            .scaleEffect(0.7)
                    )
            }
        }
        .task(id: pathOrURL) {
            guard let path = pathOrURL, !path.isEmpty else { return }
            self.image = await APIClient.shared.loadImage(pathOrURL: path, vaultToken: vaultToken)
        }
    }
}