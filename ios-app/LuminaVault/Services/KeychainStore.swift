import Foundation
import Security
import UIKit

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

@MainActor
final class AppConfig: ObservableObject {
    static let shared = AppConfig()

    @Published var pcUrl: String {
        didSet {
            let cleaned = pcUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if cleaned != pcUrl { pcUrl = cleaned }
            KeychainHelper.save(cleaned, for: "pc_url")
        }
    }

    @Published var apiKey: String {
        didSet { KeychainHelper.save(apiKey, for: "api_key") }
    }

    @Published var deviceName: String {
        didSet { UserDefaults.standard.set(deviceName, forKey: "lv_device_name") }
    }

    @Published var targetDrive: String {
        didSet { UserDefaults.standard.set(targetDrive, forKey: "lv_target_drive") }
    }

    @Published var targetFolder: String {
        didSet { UserDefaults.standard.set(targetFolder, forKey: "lv_target_folder") }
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
        didSet { UserDefaults.standard.set(wifiOnlySync, forKey: "lv_wifi_only") }
    }

    var isConfigured: Bool {
        !pcUrl.isEmpty
    }

    private init() {
        self.pcUrl = KeychainHelper.read(for: "pc_url") ?? ""
        self.apiKey = KeychainHelper.read(for: "api_key") ?? ""
        self.vaultPin = KeychainHelper.read(for: "vault_pin")
        self.deviceName = UserDefaults.standard.string(forKey: "lv_device_name") ?? UIDevice.current.name
        self.targetDrive = UserDefaults.standard.string(forKey: "lv_target_drive") ?? "D:\\"
        self.targetFolder = UserDefaults.standard.string(forKey: "lv_target_folder") ?? "iPhone 17 Pro Max"
        self.autoSyncOnOpen = UserDefaults.standard.object(forKey: "lv_auto_sync") as? Bool ?? true
        self.wifiOnlySync = UserDefaults.standard.object(forKey: "lv_wifi_only") as? Bool ?? false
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
                self.targetFolder = folder
            }
            if let device = items.first(where: { $0.name == "device" })?.value, !device.isEmpty {
                self.deviceName = device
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