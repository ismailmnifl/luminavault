import Foundation
import Security
import UIKit
import SwiftUI

// MARK: - Keychain helper
enum KeychainHelper {
    private static let service = "com.luminavault.app.keychain"

    static func save(_ value: String, for key: String) {
        guard let data = value.data(using: .utf8) else { return }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]

        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
        ]

        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var newItem = query
            newItem[kSecValueData as String] = data
            newItem[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(newItem as CFDictionary, nil)
        }
    }

    static func read(for key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]

        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    static func delete(for key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
    }
}

// MARK: - Label cleanup
func lvCleanLabel(_ raw: String) -> String {
    raw.replacingOccurrences(of: "+", with: " ")
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

// MARK: - Thread-safe config copy (for background upload callbacks)
struct ConfigSnapshot: Sendable {
    var pcUrl: String
    var apiKey: String
    var deviceName: String
    var targetDrive: String
    var targetFolder: String
    var wifiOnlySync: Bool
    var keepAliveWhileSyncing: Bool
}

final class ConfigMirror: @unchecked Sendable {
    static let shared = ConfigMirror()

    private let lock = NSLock()
    private var value: ConfigSnapshot

    private init() {
        let d = UserDefaults.standard
        let defaultName = lvCleanLabel(d.string(forKey: "lv_device_name") ?? "iPhone")
        value = ConfigSnapshot(
            pcUrl: KeychainHelper.read(for: "pc_url") ?? "",
            apiKey: KeychainHelper.read(for: "api_key") ?? "",
            deviceName: defaultName,
            targetDrive: d.string(forKey: "lv_target_drive") ?? "D:\\",
            targetFolder: lvCleanLabel(d.string(forKey: "lv_target_folder") ?? defaultName),
            wifiOnlySync: d.object(forKey: "lv_wifi_only") as? Bool ?? false,
            keepAliveWhileSyncing: d.object(forKey: "lv_keep_alive") as? Bool ?? true
        )
    }

    var snapshot: ConfigSnapshot {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func replace(with newValue: ConfigSnapshot) {
        lock.lock()
        value = newValue
        lock.unlock()
    }
}

// MARK: - App configuration
@MainActor
final class AppConfig: ObservableObject {
    static let shared = AppConfig()

    @Published var pcUrl: String {
        didSet {
            let cleaned = pcUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if cleaned != pcUrl { pcUrl = cleaned }
            KeychainHelper.save(cleaned, for: "pc_url")
            syncMirror()
        }
    }

    @Published var apiKey: String {
        didSet {
            KeychainHelper.save(apiKey, for: "api_key")
            syncMirror()
        }
    }

    @Published var deviceName: String {
        didSet {
            UserDefaults.standard.set(deviceName, forKey: "lv_device_name")
            syncMirror()
        }
    }

    @Published var targetDrive: String {
        didSet {
            UserDefaults.standard.set(targetDrive, forKey: "lv_target_drive")
            syncMirror()
        }
    }

    @Published var targetFolder: String {
        didSet {
            if targetFolder.contains("+") {
                targetFolder = targetFolder.replacingOccurrences(of: "+", with: " ")
            }
            UserDefaults.standard.set(targetFolder, forKey: "lv_target_folder")
            syncMirror()
        }
    }

    @Published var vaultPin: String? {
        didSet {
            if let pin = vaultPin, !pin.isEmpty {
                KeychainHelper.save(pin, for: "vault_pin")
            } else {
                KeychainHelper.delete(for: "vault_pin")
            }
        }
    }

    @Published var appLockEnabled: Bool {
        didSet { UserDefaults.standard.set(appLockEnabled, forKey: "lv_app_lock_enabled") }
    }

    @Published var appLockUseFaceID: Bool {
        didSet { UserDefaults.standard.set(appLockUseFaceID, forKey: "lv_app_lock_faceid") }
    }

    @Published var appLockPin: String? {
        didSet {
            if let pin = appLockPin, !pin.isEmpty {
                KeychainHelper.save(pin, for: "app_lock_pin")
            } else {
                KeychainHelper.delete(for: "app_lock_pin")
            }
        }
    }

    @Published var autoSyncOnOpen: Bool {
        didSet { UserDefaults.standard.set(autoSyncOnOpen, forKey: "lv_auto_sync") }
    }

    @Published var wifiOnlySync: Bool {
        didSet {
            UserDefaults.standard.set(wifiOnlySync, forKey: "lv_wifi_only")
            syncMirror()
        }
    }

    @Published var keepAliveWhileSyncing: Bool {
        didSet {
            UserDefaults.standard.set(keepAliveWhileSyncing, forKey: "lv_keep_alive")
            syncMirror()
        }
    }

    @Published var videosOnlyWhileCharging: Bool {
        didSet { UserDefaults.standard.set(videosOnlyWhileCharging, forKey: "lv_videos_charging_only") }
    }

    @Published var pauseSyncBelow20Battery: Bool {
        didSet { UserDefaults.standard.set(pauseSyncBelow20Battery, forKey: "lv_pause_low_battery") }
    }

    @Published var selectedBackupAlbumIds: Set<String> {
        didSet { UserDefaults.standard.set(Array(selectedBackupAlbumIds), forKey: "lv_backup_album_ids") }
    }

    @Published var skipScreenshotsOnBackup: Bool {
        didSet { UserDefaults.standard.set(skipScreenshotsOnBackup, forKey: "lv_skip_screenshots") }
    }

    @Published var appearance: AppearanceMode {
        didSet { UserDefaults.standard.set(appearance.rawValue, forKey: "lv_appearance") }
    }

    @Published var librarySort: MediaSort {
        didSet { UserDefaults.standard.set(librarySort.rawValue, forKey: "lv_library_sort") }
    }

    @Published var peopleSort: PeopleSort {
        didSet { UserDefaults.standard.set(peopleSort.rawValue, forKey: "lv_people_sort") }
    }

    @Published var showTimelineGrouping: Bool {
        didSet { UserDefaults.standard.set(showTimelineGrouping, forKey: "lv_show_timeline_grouping") }
    }

    @Published var showMemories: Bool {
        didSet { UserDefaults.standard.set(showMemories, forKey: "lv_show_memories") }
    }

    @Published var protectFavorites: Bool {
        didSet { UserDefaults.standard.set(protectFavorites, forKey: "lv_protect_favorites") }
    }

    @Published var protectedAlbumId: String {
        didSet { UserDefaults.standard.set(protectedAlbumId, forKey: "lv_protected_album_id") }
    }

    @Published var protectedAssetIds: Set<String> {
        didSet {
            UserDefaults.standard.set(Array(protectedAssetIds), forKey: "lv_protected_asset_ids")
        }
    }

    var isConfigured: Bool {
        !pcUrl.isEmpty
    }

    private init() {
        let d = UserDefaults.standard

        self.pcUrl = KeychainHelper.read(for: "pc_url") ?? ""
        self.apiKey = KeychainHelper.read(for: "api_key") ?? ""
        self.vaultPin = KeychainHelper.read(for: "vault_pin")
        self.appLockPin = KeychainHelper.read(for: "app_lock_pin")
        self.appLockEnabled = d.object(forKey: "lv_app_lock_enabled") as? Bool ?? false
        self.appLockUseFaceID = d.object(forKey: "lv_app_lock_faceid") as? Bool ?? true

        let storedName = d.string(forKey: "lv_device_name") ?? UIDevice.current.name
        let cleanDeviceName = lvCleanLabel(storedName)
        self.deviceName = cleanDeviceName

        self.targetDrive = d.string(forKey: "lv_target_drive") ?? "D:\\"
        self.targetFolder = lvCleanLabel(d.string(forKey: "lv_target_folder") ?? cleanDeviceName)

        self.autoSyncOnOpen = d.object(forKey: "lv_auto_sync") as? Bool ?? true
        self.wifiOnlySync = d.object(forKey: "lv_wifi_only") as? Bool ?? false
        self.keepAliveWhileSyncing = d.object(forKey: "lv_keep_alive") as? Bool ?? true
        self.videosOnlyWhileCharging = d.object(forKey: "lv_videos_charging_only") as? Bool ?? false
        self.pauseSyncBelow20Battery = d.object(forKey: "lv_pause_low_battery") as? Bool ?? true
        self.selectedBackupAlbumIds = Set(d.stringArray(forKey: "lv_backup_album_ids") ?? [])
        self.skipScreenshotsOnBackup = d.object(forKey: "lv_skip_screenshots") as? Bool ?? false

        self.appearance = AppearanceMode(rawValue: d.string(forKey: "lv_appearance") ?? "") ?? .dark
        self.librarySort = MediaSort(rawValue: d.string(forKey: "lv_library_sort") ?? "") ?? .newest
        self.peopleSort = PeopleSort(rawValue: d.string(forKey: "lv_people_sort") ?? "") ?? .mostPhotos

        self.showTimelineGrouping = d.object(forKey: "lv_show_timeline_grouping") as? Bool ?? false
        self.showMemories = d.object(forKey: "lv_show_memories") as? Bool ?? true
        self.protectFavorites = d.object(forKey: "lv_protect_favorites") as? Bool ?? true
        self.protectedAlbumId = d.string(forKey: "lv_protected_album_id") ?? ""
        self.protectedAssetIds = Set(d.stringArray(forKey: "lv_protected_asset_ids") ?? [])

        d.set(self.deviceName, forKey: "lv_device_name")
        d.set(self.targetFolder, forKey: "lv_target_folder")
        syncMirror()
    }

    private func syncMirror() {
        ConfigMirror.shared.replace(
            with: ConfigSnapshot(
                pcUrl: pcUrl,
                apiKey: apiKey,
                deviceName: deviceName,
                targetDrive: targetDrive,
                targetFolder: targetFolder,
                wifiOnlySync: wifiOnlySync,
                keepAliveWhileSyncing: keepAliveWhileSyncing
            )
        )
    }

    @discardableResult
    func applyPairingURL(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed) else { return false }

        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let items = comps.queryItems,
           let connect = items.first(where: { $0.name == "connect" })?.value,
           !connect.isEmpty {
            self.pcUrl = connect.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if let drive = items.first(where: { $0.name == "drive" })?.value, !drive.isEmpty {
                self.targetDrive = drive
            }
            if let folder = items.first(where: { $0.name == "folder" })?.value, !folder.isEmpty {
                self.targetFolder = lvCleanLabel(folder)
            }
            if let device = items.first(where: { $0.name == "device" })?.value, !device.isEmpty {
                self.deviceName = lvCleanLabel(device)
            }
            if let key = items.first(where: { $0.name == "key" })?.value {
                self.apiKey = key
            }
            return true
        }

        if url.scheme == "http" || url.scheme == "https" {
            self.pcUrl = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            return true
        }

        return false
    }
}