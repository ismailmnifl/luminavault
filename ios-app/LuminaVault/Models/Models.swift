import Foundation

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
    let remaining: Int?

    enum CodingKeys: String, CodingKey {
        case folderName = "folder_name"
        case syncedCount = "synced_count"
        case duplicatesBackedUp = "duplicates_backed_up"
        case liveCompanions = "live_companions"
        case totalBackedUp = "total_backed_up"
        case phoneTotal = "phone_total"
        case remaining
    }
}

struct SyncSessionState: Codable {
    let active: Bool?
    let stage: String?
    let message: String?
    let lastFilename: String?
    let sessionUploaded: Int?
    let sessionSkipped: Int?
    let lastError: String?

    enum CodingKeys: String, CodingKey {
        case active, stage, message
        case lastFilename = "last_filename"
        case sessionUploaded = "session_uploaded"
        case sessionSkipped = "session_skipped"
        case lastError = "last_error"
    }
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

// MARK: - Media Library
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
        case id, filename, width, height, duration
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