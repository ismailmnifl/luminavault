import Foundation
import AVFoundation

/// Keeps the upload loop alive between files when the iPhone screen is locked
/// (optional, controlled by `AppConfig.shared.keepAliveWhileSyncing`).
final class BackgroundKeepAlive: @unchecked Sendable {
    static let shared = BackgroundKeepAlive()

    private let lock = NSLock()
    private var player: AVAudioPlayer?
    private var isRunning = false

    private init() {}

    func start() {
        lock.lock()
        defer { lock.unlock() }
        guard !isRunning else { return }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setActive(true)

            let wav = Self.makeSilentWav(durationSeconds: 1, sampleRate: 8000)
            let p = try AVAudioPlayer(data: wav)
            p.numberOfLoops = -1
            p.volume = 0.0
            p.prepareToPlay()
            p.play()
            self.player = p
            self.isRunning = true
        } catch {
            // Best-effort; background URLSession still continues even without audio keep-alive.
        }
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        player?.stop()
        player = nil
        isRunning = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private static func makeSilentWav(durationSeconds: Int, sampleRate: Int) -> Data {
        let numSamples = durationSeconds * sampleRate
        let dataSize = numSamples * 2
        let chunkSize = 36 + dataSize

        var d = Data()
        d.append(contentsOf: "RIFF".utf8)
        d.append(littleEndian: UInt32(chunkSize))
        d.append(contentsOf: "WAVE".utf8)
        d.append(contentsOf: "fmt ".utf8)
        d.append(littleEndian: UInt32(16))
        d.append(littleEndian: UInt16(1)) // PCM
        d.append(littleEndian: UInt16(1)) // Mono
        d.append(littleEndian: UInt32(sampleRate))
        d.append(littleEndian: UInt32(sampleRate * 2))
        d.append(littleEndian: UInt16(2))
        d.append(littleEndian: UInt16(16))
        d.append(contentsOf: "data".utf8)
        d.append(littleEndian: UInt32(dataSize))
        d.append(Data(count: dataSize))
        return d
    }
}

private extension Data {
    mutating func append(littleEndian value: UInt16) {
        var v = value.littleEndian
        Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) }
    }

    mutating func append(littleEndian value: UInt32) {
        var v = value.littleEndian
        Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) }
    }
}

/// Resumable, background-safe file uploader using `URLSessionConfiguration.background`.
/// Continues uploading even when the app is backgrounded or the iPhone screen is locked.
final class BackgroundUploader: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate, @unchecked Sendable {
    static let shared = BackgroundUploader()
    static let sessionIdentifier = "com.luminavault.app.bg-uploader"

    private struct ActiveUpload {
        let totalSize: Int64
        let baseOffset: Int64
        let sliceTempURL: URL?
        let onProgress: @Sendable (Double, Int64, Int64) -> Void
        let continuation: CheckedContinuation<StreamUploadAck, Error>
        var responseData = Data()
    }

    private let lock = NSLock()
    private var activeTasks: [Int: ActiveUpload] = [:]
    private var bgCompletionHandler: (() -> Void)?

    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        cfg.sessionSendsLaunchEvents = true
        cfg.isDiscretionary = false
        cfg.shouldUseExtendedBackgroundIdleMode = true
        cfg.waitsForConnectivity = true
        cfg.timeoutIntervalForRequest = 120
        cfg.timeoutIntervalForResource = 60 * 60 * 6
        return URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    }()

    private override init() {
        super.init()
        _ = self.session
    }

    func setBackgroundCompletionHandler(_ handler: @escaping () -> Void) {
        lock.lock()
        bgCompletionHandler = handler
        lock.unlock()
    }

    func uploadFileResumable(
        fileURL: URL,
        uploadId: String,
        filename: String,
        takenAt: String?,
        makePrivate: Bool = false,
        albums: [String] = [],
        isFavorite: Bool = false,
        onProgress: @escaping @Sendable (Double, Int64, Int64) -> Void
    ) async throws -> StreamUploadAck {
        let attrs = try FileManager.default.attributesOfItem(atPath: fileURL.path)
        let totalSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
        guard totalSize > 0 else {
            throw NSError(domain: "LuminaVault", code: 2, userInfo: [NSLocalizedDescriptionKey: "Empty file"])
        }

        // Check if PC already has partial bytes from an interrupted upload
        var offset: Int64 = 0
        if let status = try? await APIClient.shared.streamStatus(uploadId: uploadId),
           status.exists,
           status.received > 0,
           status.received < totalSize {
            offset = status.received
        }

        let uploadSourceURL: URL
        var sliceTempURL: URL? = nil

        if offset > 0 {
            let sliceURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("slice_\(UUID().uuidString).part")
            try Self.writeSlice(from: fileURL, offset: offset, to: sliceURL)
            uploadSourceURL = sliceURL
            sliceTempURL = sliceURL
        } else {
            uploadSourceURL = fileURL
        }

        let req = try APIClient.shared.makeStreamUploadRequest(
            uploadId: uploadId,
            filename: filename,
            totalSize: totalSize,
            offset: offset,
            takenAt: takenAt,
            makePrivate: makePrivate,
            albums: albums,
            isFavorite: isFavorite
        )

        onProgress(Double(offset) / Double(totalSize), offset, totalSize)

        return try await withCheckedThrowingContinuation { cont in
            let task = session.uploadTask(with: req, fromFile: uploadSourceURL)
            lock.lock()
            activeTasks[task.taskIdentifier] = ActiveUpload(
                totalSize: totalSize,
                baseOffset: offset,
                sliceTempURL: sliceTempURL,
                onProgress: onProgress,
                continuation: cont
            )
            lock.unlock()
            task.resume()
        }
    }

    private static func writeSlice(from sourceURL: URL, offset: Int64, to destURL: URL) throws {
        try? FileManager.default.removeItem(at: destURL)
        FileManager.default.createFile(atPath: destURL.path, contents: nil)
        let reader = try FileHandle(forReadingFrom: sourceURL)
        let writer = try FileHandle(forWritingTo: destURL)
        defer {
            try? reader.close()
            try? writer.close()
        }
        try reader.seek(toOffset: UInt64(offset))
        while true {
            let chunk = try reader.read(upToCount: 4 * 1024 * 1024) ?? Data()
            if chunk.isEmpty { break }
            try writer.write(contentsOf: chunk)
        }
    }

    // MARK: - URLSessionTaskDelegate & URLSessionDataDelegate
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didSendBodyData bytesSent: Int64,
        totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        lock.lock()
        let entry = activeTasks[task.taskIdentifier]
        lock.unlock()
        guard let entry else { return }

        let uploadedSoFar = min(entry.totalSize, entry.baseOffset + totalBytesSent)
        let pct = entry.totalSize > 0 ? Double(uploadedSoFar) / Double(entry.totalSize) : 0
        entry.onProgress(pct, uploadedSoFar, entry.totalSize)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        activeTasks[dataTask.taskIdentifier]?.responseData.append(data)
        lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let entry = activeTasks.removeValue(forKey: task.taskIdentifier)
        lock.unlock()
        guard let entry else { return }

        if let slice = entry.sliceTempURL {
            try? FileManager.default.removeItem(at: slice)
        }

        if let error = error {
            entry.continuation.resume(throwing: error)
            return
        }

        guard let http = task.response as? HTTPURLResponse else {
            entry.continuation.resume(throwing: APIError.serverError(0, "Invalid upload response"))
            return
        }

        guard (200...299).contains(http.statusCode) else {
            var detail = HTTPURLResponse.localizedString(forStatusCode: http.statusCode)
            if let dict = try? JSONSerialization.jsonObject(with: entry.responseData) as? [String: Any],
               let msg = dict["detail"] as? String {
                detail = msg
            }
            entry.continuation.resume(throwing: APIError.serverError(http.statusCode, detail))
            return
        }

        do {
            let ack = try JSONDecoder().decode(StreamUploadAck.self, from: entry.responseData)
            entry.onProgress(1.0, entry.totalSize, entry.totalSize)
            entry.continuation.resume(returning: ack)
        } catch {
            entry.continuation.resume(
                returning: StreamUploadAck(
                    received: entry.totalSize,
                    complete: true,
                    synced: true,
                    duplicate: false,
                    filename: nil,
                    mediaId: nil
                )
            )
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        lock.lock()
        let handler = bgCompletionHandler
        bgCompletionHandler = nil
        lock.unlock()
        if let handler {
            DispatchQueue.main.async {
                handler()
            }
        }
    }
}