import Foundation
import SwiftUI
import UIKit

// MARK: - Adaptive color helpers (same palette as the PC app, light + dark)
private func lvRGB(_ r: Int, _ g: Int, _ b: Int, _ a: CGFloat = 1) -> UIColor {
    UIColor(red: CGFloat(r) / 255, green: CGFloat(g) / 255, blue: CGFloat(b) / 255, alpha: a)
}

private func lvDynamic(light: UIColor, dark: UIColor) -> Color {
    Color(UIColor { traits in
        traits.userInterfaceStyle == .dark ? dark : light
    })
}

// MARK: - PC App Color Palette
// Dark  : #090d16 / #111827 / Indigo & Cyan
// Light : slate-50 / white / slate-200 (same as the PC app's light theme)
extension Color {
    static let lvBg = lvDynamic(light: lvRGB(248, 250, 252), dark: lvRGB(9, 13, 22))
    static let lvSidebar = lvDynamic(light: lvRGB(255, 255, 255), dark: lvRGB(12, 18, 32))
    static let lvCard = lvDynamic(light: lvRGB(255, 255, 255), dark: lvRGB(17, 24, 39))
    static let lvSurface = lvDynamic(light: lvRGB(241, 245, 249), dark: lvRGB(23, 32, 51))
    static let lvBorder = lvDynamic(light: lvRGB(226, 232, 240), dark: UIColor.white.withAlphaComponent(0.08))
    static let lvText = lvDynamic(light: lvRGB(15, 23, 42), dark: lvRGB(241, 245, 249))
    static let lvMuted = lvDynamic(light: lvRGB(100, 116, 139), dark: lvRGB(148, 163, 184))

    static let lvIndigo = Color(red: 99 / 255, green: 102 / 255, blue: 241 / 255)
    static let lvCyan = Color(red: 6 / 255, green: 182 / 255, blue: 212 / 255)
    static let lvEmerald = Color(red: 16 / 255, green: 185 / 255, blue: 129 / 255)
    static let lvAmber = Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255)
    static let lvRose = Color(red: 244 / 255, green: 63 / 255, blue: 94 / 255)
}

// MARK: - Appearance (System / Light / Dark)
enum AppearanceMode: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "System"
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }

    var icon: String {
        switch self {
        case .system: return "circle.lefthalf.filled"
        case .light: return "sun.max.fill"
        case .dark: return "moon.fill"
        }
    }

    /// nil means "follow the iPhone's system setting".
    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

// MARK: - Sorting
enum MediaSort: String, CaseIterable, Identifiable {
    case newest
    case oldest
    case largest
    case smallest

    var id: String { rawValue }

    var apiValue: String { rawValue }

    var label: String {
        switch self {
        case .newest: return "Newest first"
        case .oldest: return "Oldest first"
        case .largest: return "Largest first"
        case .smallest: return "Smallest first"
        }
    }

    var shortLabel: String {
        switch self {
        case .newest: return "Newest"
        case .oldest: return "Oldest"
        case .largest: return "Largest"
        case .smallest: return "Smallest"
        }
    }

    var icon: String {
        switch self {
        case .newest: return "clock.arrow.circlepath"
        case .oldest: return "clock"
        case .largest: return "arrow.up.right.square"
        case .smallest: return "arrow.down.left.square"
        }
    }
}

enum PeopleSort: String, CaseIterable, Identifiable {
    case mostPhotos
    case fewestPhotos
    case nameAZ
    case namedFirst

    var id: String { rawValue }

    var label: String {
        switch self {
        case .mostPhotos: return "Most photos"
        case .fewestPhotos: return "Fewest photos"
        case .nameAZ: return "Name A–Z"
        case .namedFirst: return "Named first"
        }
    }

    var icon: String {
        switch self {
        case .mostPhotos: return "photo.stack"
        case .fewestPhotos: return "photo"
        case .nameAZ: return "textformat.abc"
        case .namedFirst: return "person.crop.circle.badge.checkmark"
        }
    }

    func sorted(_ people: [PersonCluster]) -> [PersonCluster] {
        switch self {
        case .mostPhotos:
            return people.sorted { $0.photoCount > $1.photoCount }
        case .fewestPhotos:
            return people.sorted { $0.photoCount < $1.photoCount }
        case .nameAZ:
            return people.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        case .namedFirst:
            return people.sorted {
                if $0.isNamed != $1.isNamed { return $0.isNamed && !$1.isNamed }
                return $0.photoCount > $1.photoCount
            }
        }
    }
}

// MARK: - Byte formatting
enum ByteFormat {
    static func string(_ bytes: Int64) -> String {
        guard bytes > 0 else { return "0 MB" }
        let kb = Double(bytes) / 1024
        let mb = kb / 1024
        let gb = mb / 1024
        let tb = gb / 1024
        if tb >= 1 { return String(format: "%.2f TB", tb) }
        if gb >= 1 { return String(format: "%.2f GB", gb) }
        if mb >= 1 { return String(format: "%.1f MB", mb) }
        return String(format: "%.0f KB", max(1, kb))
    }
}

// MARK: - System & Health
struct HealthResponse: Codable {
    let status: String
    let hostname: String?
    let currentPhoneFolder: String?
    let counts: HealthCounts?
    let phoneSync: PhoneSyncStats?
    let syncSession: SyncSessionState?

    enum CodingKeys: String, CodingKey {
        case status, hostname, counts
        case currentPhoneFolder = "current_phone_folder"
        case phoneSync = "phone_sync"
        case syncSession = "sync_session"
    }
}

struct HealthCounts: Codable {
    let media: Int?
    let `private`: Int?
    let movies: Int?
    let people: Int?
    let currentPhone: Int?
    let currentPhoneAiDone: Int?

    enum CodingKeys: String, CodingKey {
        case media, `private`, movies, people
        case currentPhone = "current_phone"
        case currentPhoneAiDone = "current_phone_ai_done"
    }
}

struct PhoneSyncStats: Codable {
    let folderName: String?
    let syncedCount: Int?
    let duplicatesBackedUp: Int?
    let liveCompanions: Int?
    let totalBackedUp: Int?
    let phoneTotal: Int?
    let phoneSynced: Int?
    let remaining: Int?
    let reportedAt: String?

    enum CodingKeys: String, CodingKey {
        case folderName = "folder_name"
        case syncedCount = "synced_count"
        case duplicatesBackedUp = "duplicates_backed_up"
        case liveCompanions = "live_companions"
        case totalBackedUp = "total_backed_up"
        case phoneTotal = "phone_total"
        case phoneSynced = "phone_synced"
        case remaining
        case reportedAt = "reported_at"
    }
}

struct SyncSessionState: Codable {
    let active: Bool?
    let stage: String?
    let message: String?
    let lastFilename: String?
    let currentFileSize: Int64?
    let receivedBytes: Int64?
    let sessionUploaded: Int?
    let sessionSkipped: Int?
    let lastError: String?

    enum CodingKeys: String, CodingKey {
        case active, stage, message
        case lastFilename = "last_filename"
        case currentFileSize = "current_file_size"
        case receivedBytes = "received_bytes"
        case sessionUploaded = "session_uploaded"
        case sessionSkipped = "session_skipped"
        case lastError = "last_error"
    }
}

// MARK: - Storage & Library Stats
struct SourceStorageStat: Codable, Identifiable, Hashable {
    var id: String { sourceLabel }
    let sourceLabel: String
    let photoCount: Int
    let videoCount: Int
    let totalCount: Int
    let totalBytes: Int64

    enum CodingKeys: String, CodingKey {
        case sourceLabel = "source_label"
        case photoCount = "photo_count"
        case videoCount = "video_count"
        case totalCount = "total_count"
        case totalBytes = "total_bytes"
    }
}

struct DriveStorageStat: Codable, Identifiable, Hashable {
    var id: String { mountpoint }
    let mountpoint: String
    let totalGb: Double
    let freeGb: Double
    let usedPercent: Double
    let mediaBytes: Int64

    enum CodingKeys: String, CodingKey {
        case mountpoint
        case totalGb = "total_gb"
        case freeGb = "free_gb"
        case usedPercent = "used_percent"
        case mediaBytes = "media_bytes"
    }
}

struct PCStorageStats: Codable {
    let photosCount: Int
    let photosBytes: Int64
    let videosCount: Int
    let videosBytes: Int64
    let liveCompanionsCount: Int
    let liveCompanionsBytes: Int64
    let privateCount: Int
    let privateBytes: Int64
    let moviesCount: Int
    let seriesEpisodesCount: Int
    let animeEpisodesCount: Int
    let watchBytes: Int64
    let totalMediaBytes: Int64
    let grandTotalBytes: Int64
    let aiIndexedCount: Int
    let aiPendingCount: Int
    let peopleCount: Int
    let gpsCount: Int
    let bySource: [SourceStorageStat]
    let drives: [DriveStorageStat]

    enum CodingKeys: String, CodingKey {
        case photosCount = "photos_count"
        case photosBytes = "photos_bytes"
        case videosCount = "videos_count"
        case videosBytes = "videos_bytes"
        case liveCompanionsCount = "live_companions_count"
        case liveCompanionsBytes = "live_companions_bytes"
        case privateCount = "private_count"
        case privateBytes = "private_bytes"
        case moviesCount = "movies_count"
        case seriesEpisodesCount = "series_episodes_count"
        case animeEpisodesCount = "anime_episodes_count"
        case watchBytes = "watch_bytes"
        case totalMediaBytes = "total_media_bytes"
        case grandTotalBytes = "grand_total_bytes"
        case aiIndexedCount = "ai_indexed_count"
        case aiPendingCount = "ai_pending_count"
        case peopleCount = "people_count"
        case gpsCount = "gps_count"
        case bySource = "by_source"
        case drives
    }
}

struct PhoneStorageStats: Codable {
    let deviceName: String?
    let folderName: String?
    let phoneTotal: Int?
    let syncedCount: Int?
    let pendingCount: Int?
    let photosCount: Int?
    let videosCount: Int?
    let photosBytes: Int64?
    let videosBytes: Int64?
    let totalBytes: Int64?
    let deviceTotalBytes: Int64?
    let deviceFreeBytes: Int64?
    let reportedAt: String?

    enum CodingKeys: String, CodingKey {
        case deviceName = "device_name"
        case folderName = "folder_name"
        case phoneTotal = "phone_total"
        case syncedCount = "synced_count"
        case pendingCount = "pending_count"
        case photosCount = "photos_count"
        case videosCount = "videos_count"
        case photosBytes = "photos_bytes"
        case videosBytes = "videos_bytes"
        case totalBytes = "total_bytes"
        case deviceTotalBytes = "device_total_bytes"
        case deviceFreeBytes = "device_free_bytes"
        case reportedAt = "reported_at"
    }
}

struct LibraryStatsResponse: Codable {
    let pc: PCStorageStats
    let phone: PhoneStorageStats?
}

// MARK: - Drives & Sync Config
struct DriveInfo: Codable, Identifiable, Hashable {
    var id: String { mountpoint }
    let mountpoint: String
    let fstype: String?
    let totalGb: Double?
    let freeGb: Double?
    let usedPercent: Double?

    enum CodingKeys: String, CodingKey {
        case mountpoint, fstype
        case totalGb = "total_gb"
        case freeGb = "free_gb"
        case usedPercent = "used_percent"
    }
}

struct DrivesResponse: Codable {
    let drives: [DriveInfo]
}

struct SyncConfig: Codable {
    var drive: String
    var folderName: String

    enum CodingKeys: String, CodingKey {
        case drive
        case folderName = "folder_name"
    }
}

struct SyncedNamesResponse: Codable {
    let folderName: String?
    let count: Int?
    let filenames: [String]?
    let stems: [String]?

    enum CodingKeys: String, CodingKey {
        case folderName = "folder_name"
        case count, filenames, stems
    }
}

struct SyncCheckItem: Codable {
    let clientId: String
    let filename: String
    let fileSize: Int64
    let fileHash: String?

    enum CodingKeys: String, CodingKey {
        case clientId = "client_id"
        case filename
        case fileSize = "file_size"
        case fileHash = "file_hash"
    }
}

struct SyncCheckResultItem: Codable {
    let clientId: String
    let synced: Bool

    enum CodingKeys: String, CodingKey {
        case clientId = "client_id"
        case synced
    }
}

struct SyncCheckResponse: Codable {
    let results: [SyncCheckResultItem]
    let syncedCount: Int?
    let unsyncedCount: Int?

    enum CodingKeys: String, CodingKey {
        case results
        case syncedCount = "synced_count"
        case unsyncedCount = "unsynced_count"
    }
}

struct VerifyBackedUpResponse: Codable {
    let verifiedClientIds: [String]

    enum CodingKeys: String, CodingKey {
        case verifiedClientIds = "verified_client_ids"
    }
}

// MARK: - Resumable background uploads
struct StreamUploadAck: Codable {
    let received: Int64?
    let complete: Bool?
    let synced: Bool?
    let duplicate: Bool?
    let filename: String?
    let mediaId: Int?

    enum CodingKeys: String, CodingKey {
        case received, complete, synced, duplicate, filename
        case mediaId = "media_id"
    }
}

struct StreamStatusResponse: Codable {
    let exists: Bool
    let received: Int64
    let total: Int64?
}

// MARK: - Video streaming (HLS)
struct HLSStartResponse: Codable {
    let playlistUrl: String

    enum CodingKeys: String, CodingKey {
        case playlistUrl = "playlist_url"
    }
}

// MARK: - Media Library, Memories, Places & Duplicates
struct MediaItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let sourceLabel: String?
    let mediaType: String
    let fileSize: Int64?
    let width: Int?
    let height: Int?
    let duration: Double?
    let takenAt: String?
    let cameraModel: String?
    let latitude: Double?
    let longitude: Double?
    let nsfwScore: Double?
    let aiProcessed: Bool?
    let isPrivate: Bool?
    let vaultReviewStatus: String?
    let originalPath: String?
    let hasLiveVideo: Bool?
    let liveVideoUrl: String?
    let thumbUrl: String?
    let fileUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, filename, width, height, duration, latitude, longitude
        case sourceLabel = "source_label"
        case mediaType = "media_type"
        case fileSize = "file_size"
        case takenAt = "taken_at"
        case cameraModel = "camera_model"
        case nsfwScore = "nsfw_score"
        case aiProcessed = "ai_processed"
        case isPrivate = "is_private"
        case vaultReviewStatus = "vault_review_status"
        case originalPath = "original_path"
        case hasLiveVideo = "has_live_video"
        case liveVideoUrl = "live_video_url"
        case thumbUrl = "thumb_url"
        case fileUrl = "file_url"
    }
}

struct MediaListResponse: Codable {
    let items: [MediaItem]
    let total: Int
    let mode: String?
}

struct MemoriesResponse: Codable {
    let items: [MediaItem]
    let dateLabel: String?

    enum CodingKeys: String, CodingKey {
        case items
        case dateLabel = "date_label"
    }
}

struct PlacesResponse: Codable {
    let items: [MediaItem]
    let total: Int
}

struct DuplicateItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let currentPath: String?
    let sourceLabel: String?
    let fileSize: Int64
    let thumbUrl: String?
    let takenAt: String?

    enum CodingKeys: String, CodingKey {
        case id, filename
        case currentPath = "current_path"
        case sourceLabel = "source_label"
        case fileSize = "file_size"
        case thumbUrl = "thumb_url"
        case takenAt = "taken_at"
    }
}

struct DuplicateGroup: Codable, Identifiable, Hashable {
    var id: String { fileHash }
    let fileHash: String
    let fileSize: Int64
    let count: Int
    let reclaimableBytes: Int64
    let items: [DuplicateItem]

    enum CodingKeys: String, CodingKey {
        case count, items
        case fileHash = "file_hash"
        case fileSize = "file_size"
        case reclaimableBytes = "reclaimable_bytes"
    }
}

struct DuplicatesResponse: Codable {
    let groups: [DuplicateGroup]
    let totalReclaimableBytes: Int64

    enum CodingKeys: String, CodingKey {
        case groups
        case totalReclaimableBytes = "total_reclaimable_bytes"
    }
}

struct SourceFolder: Codable, Identifiable, Hashable {
    var id: String { sourceLabel }
    let sourceLabel: String
    let count: Int

    enum CodingKeys: String, CodingKey {
        case sourceLabel = "source_label"
        case count
    }
}

struct SourcesResponse: Codable {
    let sources: [SourceFolder]
}

// MARK: - People
struct PersonCluster: Codable, Identifiable, Hashable {
    let id: Int
    var name: String
    var isNamed: Bool
    let photoCount: Int
    let avatarUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, name
        case isNamed = "is_named"
        case photoCount = "photo_count"
        case avatarUrl = "avatar_url"
    }
}

struct PeopleResponse: Codable {
    let people: [PersonCluster]
}

// MARK: - Watch (Movies, Series, Anime)
struct CastMember: Codable, Hashable {
    let name: String?
    let character: String?
    let profile: String?
}

struct MovieItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let currentPath: String?
    let cleanTitle: String?
    let releaseYear: Int?
    let title: String?
    let overview: String?
    let posterUrl: String?
    let backdropUrl: String?
    let genres: [String]?
    let rating: Double?
    let runtime: Int?
    let duration: Double?
    let mediaKind: String?
    let watchProgress: Double?
    let watchCompleted: Bool?
    let hasSubtitles: Bool?
    let subtitleUrl: String?
    let streamUrl: String?
    let cast: [CastMember]?

    enum CodingKeys: String, CodingKey {
        case id, filename, title, overview, genres, rating, runtime, duration, cast
        case currentPath = "current_path"
        case cleanTitle = "clean_title"
        case releaseYear = "release_year"
        case posterUrl = "poster_url"
        case backdropUrl = "backdrop_url"
        case mediaKind = "media_kind"
        case watchProgress = "watch_progress"
        case watchCompleted = "watch_completed"
        case hasSubtitles = "has_subtitles"
        case subtitleUrl = "subtitle_url"
        case streamUrl = "stream_url"
    }
}

struct EpisodeItem: Codable, Identifiable, Hashable {
    let id: Int
    let episodeNumber: Int?
    let episodeTitle: String?
    let filename: String
    let duration: Double?
    let runtime: Int?
    let watchProgress: Double?
    let watchCompleted: Bool?
    let hasSubtitles: Bool?
    let subtitleUrl: String?
    let streamUrl: String?
    let currentPath: String?

    enum CodingKeys: String, CodingKey {
        case id, filename, duration, runtime
        case episodeNumber = "episode_number"
        case episodeTitle = "episode_title"
        case watchProgress = "watch_progress"
        case watchCompleted = "watch_completed"
        case hasSubtitles = "has_subtitles"
        case subtitleUrl = "subtitle_url"
        case streamUrl = "stream_url"
        case currentPath = "current_path"
    }
}

struct SeriesGroup: Codable, Identifiable, Hashable {
    var id: String { "\(mediaKind)_\(primaryId)" }
    let mediaKind: String
    let seriesTitle: String
    let primaryId: Int
    let currentPath: String?
    let posterUrl: String?
    let backdropUrl: String?
    let overview: String?
    let genres: [String]?
    let rating: Double?
    let releaseYear: Int?
    let seasons: [String: [EpisodeItem]]
    let episodeCount: Int
    let seasonCount: Int

    enum CodingKeys: String, CodingKey {
        case overview, genres, rating, seasons
        case mediaKind = "media_kind"
        case seriesTitle = "series_title"
        case primaryId = "primary_id"
        case currentPath = "current_path"
        case posterUrl = "poster_url"
        case backdropUrl = "backdrop_url"
        case releaseYear = "release_year"
        case episodeCount = "episode_count"
        case seasonCount = "season_count"
    }
}

struct ContinueWatchingItem: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let episodeLabel: String?
    let posterUrl: String?
    let mediaKind: String?
    let watchProgress: Double
    let duration: Double
    let streamUrl: String
    let currentPath: String?
    let hasSubtitles: Bool?
    let subtitleUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, title, duration
        case episodeLabel = "episode_label"
        case posterUrl = "poster_url"
        case mediaKind = "media_kind"
        case watchProgress = "watch_progress"
        case streamUrl = "stream_url"
        case currentPath = "current_path"
        case hasSubtitles = "has_subtitles"
        case subtitleUrl = "subtitle_url"
    }
}

struct MoviesResponse: Codable {
    let movies: [MovieItem]
    let series: [SeriesGroup]
    let anime: [SeriesGroup]
    let continueWatching: [ContinueWatchingItem]

    enum CodingKeys: String, CodingKey {
        case movies, series, anime
        case continueWatching = "continue_watching"
    }
}

// MARK: - Private Vault
struct VaultStatus: Codable {
    let hasPin: Bool
    let unlocked: Bool
    let privateCount: Int
    let pendingReviewCount: Int

    enum CodingKeys: String, CodingKey {
        case unlocked
        case hasPin = "has_pin"
        case privateCount = "private_count"
        case pendingReviewCount = "pending_review_count"
    }
}

struct VaultUnlockResponse: Codable {
    let token: String
}

struct VaultItemsResponse: Codable {
    let items: [MediaItem]
}