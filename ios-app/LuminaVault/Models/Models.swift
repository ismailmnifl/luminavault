import Foundation
import SwiftUI
import UIKit

// MARK: - Adaptive color helpers (Unified LuminaVault 2.0 Palette)
private func lvRGB(_ r: Int, _ g: Int, _ b: Int, _ a: CGFloat = 1) -> UIColor {
    UIColor(red: CGFloat(r) / 255, green: CGFloat(g) / 255, blue: CGFloat(b) / 255, alpha: a)
}

private func lvDynamic(light: UIColor, dark: UIColor) -> Color {
    Color(UIColor { traits in
        traits.userInterfaceStyle == .dark ? dark : light
    })
}

extension Color {
    static let lvBg = lvDynamic(light: lvRGB(248, 250, 252), dark: lvRGB(11, 16, 32))          // #F8FAFC / #0B1020
    static let lvSidebar = lvDynamic(light: lvRGB(255, 255, 255), dark: lvRGB(15, 23, 42))    // #FFFFFF / #0F172A
    static let lvCard = lvDynamic(light: lvRGB(255, 255, 255), dark: lvRGB(30, 41, 59))       // #FFFFFF / #1E293B
    static let lvSurface = lvDynamic(light: lvRGB(241, 245, 249), dark: lvRGB(51, 65, 85))    // #F1F5F9 / #334155
    static let lvDeepNavy = lvDynamic(light: lvRGB(241, 245, 249), dark: lvRGB(15, 23, 42))   // #F1F5F9 / #0F172A
    static let lvBorder = lvDynamic(light: lvRGB(226, 232, 240), dark: lvRGB(55, 65, 81))     // #E2E8F0 / #374151
    static let lvText = lvDynamic(light: lvRGB(15, 23, 42), dark: lvRGB(248, 250, 252))       // #0F172A / #F8FAFC
    static let lvMuted = lvDynamic(light: lvRGB(100, 116, 139), dark: lvRGB(148, 163, 184))   // #64748B / #94A3B8

    static let lvPrimary = Color(red: 59 / 255, green: 130 / 255, blue: 246 / 255)            // #3B82F6
    static let lvPrimaryHover = Color(red: 37 / 255, green: 99 / 255, blue: 235 / 255)        // #2563EB
    static let lvAccent = Color(red: 139 / 255, green: 92 / 255, blue: 246 / 255)             // #8B5CF6
    static let lvIndigo = Color(red: 59 / 255, green: 130 / 255, blue: 246 / 255)             // Primary Blue #3B82F6
    static let lvIndigoPure = Color(red: 99 / 255, green: 102 / 255, blue: 241 / 255)         // #6366F1
    static let lvCyan = Color(red: 6 / 255, green: 182 / 255, blue: 212 / 255)                // #06B6D4
    static let lvEmerald = Color(red: 16 / 255, green: 185 / 255, blue: 129 / 255)            // #10B981
    static let lvAmber = Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255)              // #F59E0B
    static let lvRose = Color(red: 239 / 255, green: 68 / 255, blue: 68 / 255)                // #EF4444
}

extension LinearGradient {
    static let lvPrimary = LinearGradient(
        colors: [Color.lvPrimaryHover, Color.lvPrimary],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
    static let lvBackup = LinearGradient(
        colors: [Color.lvCyan, Color.lvPrimaryHover],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
    static let lvAccent = LinearGradient(
        colors: [Color.lvAccent, Color.lvIndigoPure],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
    static let lvMemories = LinearGradient(
        colors: [Color.lvPrimaryHover, Color.lvAccent],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
}

// MARK: - Consistent Full-Width Offline State
struct OfflinePCView: View {
    let subtitle: String

    var body: some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "wifi.slash")
                .font(.system(size: 40))
                .foregroundStyle(Color.lvMuted)
            Text("PC is Offline")
                .font(.headline)
                .foregroundStyle(Color.lvText)
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(Color.lvMuted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 40)
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Appearance (Light / Dark)
enum AppearanceMode: String, CaseIterable, Identifiable {
    case light
    case dark

    var id: String { rawValue }

    var label: String {
        switch self {
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }

    var icon: String {
        switch self {
        case .light: return "sun.max.fill"
        case .dark: return "moon.stars.fill"
        }
    }

    var colorScheme: ColorScheme {
        switch self {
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

enum DocumentSort: String, CaseIterable, Identifiable {
    case newest
    case oldest
    case largest
    case smallest
    case name

    var id: String { rawValue }

    var label: String {
        switch self {
        case .newest: return "Newest first"
        case .oldest: return "Oldest first"
        case .largest: return "Largest first"
        case .smallest: return "Smallest first"
        case .name: return "Name A–Z"
        }
    }

    var shortLabel: String {
        switch self {
        case .newest: return "Newest"
        case .oldest: return "Oldest"
        case .largest: return "Largest"
        case .smallest: return "Smallest"
        case .name: return "A–Z"
        }
    }

    var icon: String {
        switch self {
        case .newest: return "clock.arrow.circlepath"
        case .oldest: return "clock"
        case .largest: return "arrow.up.right.square"
        case .smallest: return "arrow.down.left.square"
        case .name: return "textformat.abc"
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
    let favorites: Int?
    let `private`: Int?
    let trash: Int?
    let archive: Int?
    let documents: Int?
    let movies: Int?
    let people: Int?
    let currentPhone: Int?
    let currentPhoneAiDone: Int?

    enum CodingKeys: String, CodingKey {
        case media, favorites, `private`, trash, archive, documents, movies, people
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
    var storageTemplate: String?

    enum CodingKeys: String, CodingKey {
        case drive
        case folderName = "folder_name"
        case storageTemplate = "storage_template"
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
    var takenAt: String? = nil

    enum CodingKeys: String, CodingKey {
        case clientId = "client_id"
        case filename
        case fileSize = "file_size"
        case fileHash = "file_hash"
        case takenAt = "taken_at"
    }
}

struct SyncCheckResultItem: Codable {
    let clientId: String
    let synced: Bool
    let matchReason: String?

    enum CodingKeys: String, CodingKey {
        case clientId = "client_id"
        case synced
        case matchReason = "match_reason"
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

struct SyncMetadataItem: Codable {
    let filename: String
    let fileSize: Int64
    let fileHash: String?
    let albums: [String]
    let isFavorite: Bool

    enum CodingKeys: String, CodingKey {
        case filename, albums
        case fileSize = "file_size"
        case fileHash = "file_hash"
        case isFavorite = "is_favorite"
    }
}

struct SyncMetadataResponse: Codable {
    let synced: Int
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

// MARK: - Media Library, Albums, Memories, Places, Trips & Duplicates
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
    let locationName: String?
    let aiCaption: String?
    let ocrText: String?
    let blurScore: Double?
    let nsfwScore: Double?
    let aiProcessed: Bool?
    let isPrivate: Bool?
    let isEncrypted: Bool?
    let isArchived: Bool?
    let isFavorite: Bool?
    let deletedAt: String?
    let stackId: String?
    let editedFileUrl: String?
    let isPanorama: Bool?
    let is360: Bool?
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
        case locationName = "location_name"
        case aiCaption = "ai_caption"
        case ocrText = "ocr_text"
        case blurScore = "blur_score"
        case nsfwScore = "nsfw_score"
        case aiProcessed = "ai_processed"
        case isPrivate = "is_private"
        case isEncrypted = "is_encrypted"
        case isArchived = "is_archived"
        case isFavorite = "is_favorite"
        case deletedAt = "deleted_at"
        case stackId = "stack_id"
        case editedFileUrl = "edited_file_url"
        case isPanorama = "is_panorama"
        case is360 = "is_360"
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

struct VirtualAlbum: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let description: String?
    let isSmart: Bool
    let itemCount: Int
    let coverUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, name, description
        case isSmart = "is_smart"
        case itemCount = "item_count"
        case coverUrl = "cover_url"
    }
}

struct AlbumsResponse: Codable {
    let albums: [VirtualAlbum]
}

struct AlbumMediaResponse: Codable {
    let album: VirtualAlbum
    let items: [MediaItem]
}

struct CreateAlbumResponse: Codable {
    let id: Int
    let name: String
    let isSmart: Bool

    enum CodingKeys: String, CodingKey {
        case id, name
        case isSmart = "is_smart"
    }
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

struct TripMemory: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let location: String
    let startDate: String
    let endDate: String
    let count: Int
    let coverUrl: String?
    let mediaIds: [Int]

    enum CodingKeys: String, CodingKey {
        case id, title, location, count
        case startDate = "start_date"
        case endDate = "end_date"
        case coverUrl = "cover_url"
        case mediaIds = "media_ids"
    }
}

struct TripsResponse: Codable {
    let trips: [TripMemory]
}

struct YearHighlightItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let mediaType: String
    let takenAt: String?
    let thumbUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, filename
        case mediaType = "media_type"
        case takenAt = "taken_at"
        case thumbUrl = "thumb_url"
    }
}

struct YearPersonItem: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let cnt: Int
}

struct YearInReviewResponse: Codable {
    let year: Int
    let totalItems: Int
    let photosCount: Int
    let videosCount: Int
    let places: [String]
    let topPeople: [YearPersonItem]
    let highlights: [YearHighlightItem]

    enum CodingKeys: String, CodingKey {
        case year, places, highlights
        case totalItems = "total_items"
        case photosCount = "photos_count"
        case videosCount = "videos_count"
        case topPeople = "top_people"
    }
}

struct PhotoEditRequest: Codable {
    var rotate: Int = 0
    var flipH: Bool = false
    var brightness: Double = 1.0
    var contrast: Double = 1.0
    var saturation: Double = 1.0
    var grayscale: Bool = false
    var crop: [String: Double]? = nil

    enum CodingKeys: String, CodingKey {
        case rotate, brightness, contrast, saturation, grayscale, crop
        case flipH = "flip_h"
    }
}

struct PhotoEditResponse: Codable {
    let saved: Bool
    let editedFileUrl: String?

    enum CodingKeys: String, CodingKey {
        case saved
        case editedFileUrl = "edited_file_url"
    }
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

struct SimilarItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let fileSize: Int64
    let blurScore: Double
    let thumbUrl: String?
    let sourceLabel: String?

    enum CodingKeys: String, CodingKey {
        case id, filename
        case fileSize = "file_size"
        case blurScore = "blur_score"
        case thumbUrl = "thumb_url"
        case sourceLabel = "source_label"
    }
}

struct SimilarGroup: Codable, Identifiable, Hashable {
    var id: String { groupId }
    let groupId: String
    let count: Int
    let items: [SimilarItem]

    enum CodingKeys: String, CodingKey {
        case groupId = "group_id"
        case count, items
    }
}

struct SimilarResponse: Codable {
    let groups: [SimilarGroup]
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

struct ShareCreateResponse: Codable {
    let token: String
    let expiresAt: String
    let isPhotoRequest: Bool

    enum CodingKeys: String, CodingKey {
        case token
        case expiresAt = "expires_at"
        case isPhotoRequest = "is_photo_request"
    }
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
    let introStart: Double?
    let introEnd: Double?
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
        case introStart = "intro_start"
        case introEnd = "intro_end"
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
    let introStart: Double?
    let introEnd: Double?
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
        case introStart = "intro_start"
        case introEnd = "intro_end"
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
    let more: [MovieItem]?
    let continueWatching: [ContinueWatchingItem]

    enum CodingKeys: String, CodingKey {
        case movies, series, anime, more
        case continueWatching = "continue_watching"
    }
}

struct MovieAudioTrack: Codable, Identifiable, Hashable {
    var id: Int { index }
    let index: Int
    let codec: String?
    let language: String?
    let title: String
}

struct MovieSubtitleTrack: Codable, Identifiable, Hashable {
    var id: Int { index }
    let index: Int
    let codec: String?
    let language: String?
    let title: String
}

struct MovieTracksResponse: Codable {
    let videoCodec: String?
    let audioTracks: [MovieAudioTrack]
    let subtitleTracks: [MovieSubtitleTrack]
    let recommendedMode: String?
    let hwEncoders: [String]?

    enum CodingKeys: String, CodingKey {
        case videoCodec = "video_codec"
        case audioTracks = "audio_tracks"
        case subtitleTracks = "subtitle_tracks"
        case recommendedMode = "recommended_mode"
        case hwEncoders = "hw_encoders"
    }
}

struct SyncPlayRoom: Codable {
    let code: String
    let movieId: Int
    let host: String
    let playing: Bool
    let position: Double
    let livePosition: Double?
    let participants: [String]

    enum CodingKeys: String, CodingKey {
        case code, host, playing, position, participants
        case movieId = "movie_id"
        case livePosition = "live_position"
    }
}

// MARK: - Private Vault
struct VaultStatus: Codable {
    let hasPin: Bool
    let hasDecoyPin: Bool?
    let encryptFiles: Bool?
    let unlocked: Bool
    let privateCount: Int
    let pendingReviewCount: Int

    enum CodingKeys: String, CodingKey {
        case unlocked
        case hasPin = "has_pin"
        case hasDecoyPin = "has_decoy_pin"
        case encryptFiles = "encrypt_files"
        case privateCount = "private_count"
        case pendingReviewCount = "pending_review_count"
    }
}

struct VaultUnlockResponse: Codable {
    let token: String
    let isDecoy: Bool?

    enum CodingKeys: String, CodingKey {
        case token
        case isDecoy = "is_decoy"
    }
}

struct VaultItemsResponse: Codable {
    let items: [MediaItem]
}

// MARK: - Review & Clean Categories
struct CleanupCounts: Codable {
    let screenshots: Int
    let lowRes: Int
    let blurry: Int?
    let damaged: Int
    let badFaces: Int

    enum CodingKeys: String, CodingKey {
        case screenshots, blurry, damaged
        case lowRes = "low_res"
        case badFaces = "bad_faces"
    }
}

struct CleanupCategoriesResponse: Codable {
    let counts: CleanupCounts
    let category: String
    let items: [MediaItem]
}

// MARK: - Documents
struct DocumentItem: Codable, Identifiable, Hashable {
    let id: Int
    let filename: String
    let sourceLabel: String
    let docCategory: String
    let `extension`: String
    let fileSize: Int64
    var isFavorite: Bool
    let isArchived: Bool
    let deletedAt: String?
    let modifiedAt: String?
    let createdAt: String?
    let originalPath: String?
    let snippet: String?
    let fileUrl: String

    enum CodingKeys: String, CodingKey {
        case id, filename, `extension`, snippet
        case sourceLabel = "source_label"
        case docCategory = "doc_category"
        case fileSize = "file_size"
        case isFavorite = "is_favorite"
        case isArchived = "is_archived"
        case deletedAt = "deleted_at"
        case modifiedAt = "modified_at"
        case createdAt = "created_at"
        case originalPath = "original_path"
        case fileUrl = "file_url"
    }
}

struct DocumentListResponse: Codable {
    let items: [DocumentItem]
    let total: Int
}

struct DocumentStatusResponse: Codable {
    let scanning: Bool
    let scannedFiles: Int?
    let newDocs: Int?
    let total: Int?

    enum CodingKeys: String, CodingKey {
        case scanning, total
        case scannedFiles = "scanned_files"
        case newDocs = "new_docs"
    }
}

struct DocConfigResponse: Codable {
    let drive: String
    let folderName: String
    let destination: String

    enum CodingKeys: String, CodingKey {
        case drive, destination
        case folderName = "folder_name"
    }
}

// MARK: - Family Profiles
struct UserProfile: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let avatarColor: String
    let isAdmin: Bool
    let partnerSharePersonIds: [Int]?
    let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, name
        case avatarColor = "avatar_color"
        case isAdmin = "is_admin"
        case partnerSharePersonIds = "partner_share_person_ids"
        case createdAt = "created_at"
    }
}

struct ProfilesResponse: Codable {
    let profiles: [UserProfile]
}

struct CreateProfileResponse: Codable {
    let id: Int
}

// MARK: - Automation Workflows, Share Links & Excluded Folders
struct AutomationRule: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let enabled: Bool
    let triggerType: String
    let condition: [String: String]
    let action: [String: String]

    enum CodingKeys: String, CodingKey {
        case id, name, enabled, condition, action
        case triggerType = "trigger_type"
    }
}

struct WorkflowsResponse: Codable {
    let workflows: [AutomationRule]
}

struct ShareLinkItem: Codable, Identifiable, Hashable {
    let id: Int
    let token: String
    let title: String
    let albumId: Int?
    let expiresAt: String?
    let isPhotoRequest: Bool
    let targetFolder: String?
    let uploadCount: Int
    let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, token, title
        case albumId = "album_id"
        case expiresAt = "expires_at"
        case isPhotoRequest = "is_photo_request"
        case targetFolder = "target_folder"
        case uploadCount = "upload_count"
        case createdAt = "created_at"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        token = try c.decode(String.self, forKey: .token)
        title = try c.decode(String.self, forKey: .title)
        albumId = try c.decodeIfPresent(Int.self, forKey: .albumId)
        expiresAt = try c.decodeIfPresent(String.self, forKey: .expiresAt)
        if let b = try? c.decode(Bool.self, forKey: .isPhotoRequest) {
            isPhotoRequest = b
        } else if let n = try? c.decode(Int.self, forKey: .isPhotoRequest) {
            isPhotoRequest = n != 0
        } else {
            isPhotoRequest = false
        }
        targetFolder = try c.decodeIfPresent(String.self, forKey: .targetFolder)
        uploadCount = (try? c.decode(Int.self, forKey: .uploadCount)) ?? 0
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
    }
}

struct SharesResponse: Codable {
    let shares: [ShareLinkItem]
}

struct ExcludedFolder: Codable, Identifiable, Hashable {
    let id: Int
    let path: String
    let label: String
    let createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, path, label
        case createdAt = "created_at"
    }
}

struct ExcludedFoldersResponse: Codable {
    let folders: [ExcludedFolder]
}