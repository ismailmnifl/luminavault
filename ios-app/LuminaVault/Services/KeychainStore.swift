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
/// Old QR codes / Shortcuts encoded spaces as "+", which created a second
/// "iPhone+17+Pro+Max" folder on the PC. Every folder / device name goes
/// through this so only "iPhone 17 Pro Max" is ever used.
func lvCleanLabel(_ raw: String) -> String {
    raw.replacingOccurrences(of: "+", with: " ")
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

// MARK: - Thread-safe config copy (for background upload callbacks)
/// Background URLSession callbacks arrive on a background queue, possibly before
/// the UI exists. This lock-protected copy lets them read the PC address and key
/// without touching the main actor.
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
        value = ConfigSnapshot(
            pcUrl: KeychainHelper.read(for: "pc_url") ?? "",
            apiKey: KeychainHelper.read(for: "api_key") ?? "",
            deviceName: lvCleanLabel(d.string(forKey: "lv_device_name") ?? "iPhone"),
            targetDrive: d.string(forKey: "lv_target_drive") ?? "D:\\",
            targetFolder: lvCleanLabel(d.string(forKey: "lv_target_folder") ?? "iPhone 17 Pro Max"),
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
            // Never allow a "+" in the folder name (see lvCleanLabel)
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

    @Published var autoSyncOnOpen: Bool {
        didSet { UserDefaults.standard.set(autoSyncOnOpen, forKey: "lv_auto_sync") }
    }

    @Published var wifiOnlySync: Bool {
        didSet {
            UserDefaults.standard.set(wifiOnlySync, forKey: "lv_wifi_only")
            syncMirror()
        }
    }

    /// Plays an inaudible sound while a sync is running so iOS keeps the app
    /// alive when the screen is locked.
    @Published var keepAliveWhileSyncing: Bool {
        didSet {
            UserDefaults.standard.set(keepAliveWhileSyncing, forKey: "lv_keep_alive")
            syncMirror()
        }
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

    var isConfigured: Bool {
        !pcUrl.isEmpty
    }

    private init() {
        let d = UserDefaults.standard

        self.pcUrl = KeychainHelper.read(for: "pc_url") ?? ""
        self.apiKey = KeychainHelper.read(for: "api_key") ?? ""
        self.vaultPin = KeychainHelper.read(for: "vault_pin")

        let storedName = d.string(forKey: "lv_device_name") ?? UIDevice.current.name
        self.deviceName = lvCleanLabel(storedName)

        self.targetDrive = d.string(forKey: "lv_target_drive") ?? "D:\\"
        self.targetFolder = lvCleanLabel(d.string(forKey: "lv_target_folder") ?? "iPhone 17 Pro Max")

        self.autoSyncOnOpen = d.object(forKey: "lv_auto_sync") as? Bool ?? true
        self.wifiOnlySync = d.object(forKey: "lv_wifi_only") as? Bool ?? false
        self.keepAliveWhileSyncing = d.object(forKey: "lv_keep_alive") as? Bool ?? true

        self.appearance = AppearanceMode(rawValue: d.string(forKey: "lv_appearance") ?? "") ?? .system
        self.librarySort = MediaSort(rawValue: d.string(forKey: "lv_library_sort") ?? "") ?? .newest
        self.peopleSort = PeopleSort(rawValue: d.string(forKey: "lv_people_sort") ?? "") ?? .mostPhotos

        // Save cleaned values so the "+" never comes back and the background
        // uploader sees the same device name as the UI.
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