import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var config = AppConfig.shared

    let onOpenQR: () -> Void
    let onSaved: () -> Void

    @State private var testStatus: String? = nil
    @State private var isTesting = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Appearance") {
                    Picker("Theme", selection: $config.appearance) {
                        ForEach(AppearanceMode.allCases) { mode in
                            Label(mode.label, systemImage: mode.icon).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Section("PC Connection") {
                    Button {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            onOpenQR()
                        }
                    } label: {
                        Label("Scan PC QR Code", systemImage: "qrcode.viewfinder")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lvIndigo)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("PC Tailscale URL")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        TextField("https://your-pc.tailnet.ts.net", text: $config.pcUrl)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .font(.subheadline)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Device Name")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        TextField("iPhone 17 Pro Max", text: $config.deviceName)
                            .font(.subheadline)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("QR Pairing Key (X-API-Key)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        SecureField("Optional pairing key", text: $config.apiKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .font(.subheadline)
                    }

                    Button {
                        Task { await testConnection() }
                    } label: {
                        HStack {
                            Text(isTesting ? "Testing..." : "Test Connection")
                            Spacer()
                            if let st = testStatus {
                                Text(st)
                                    .font(.caption)
                                    .foregroundStyle(st.contains("Online") ? .green : .red)
                            }
                        }
                    }
                    .disabled(isTesting || config.pcUrl.isEmpty)
                }

                Section("Sync Preferences") {
                    Toggle("Auto-Sync when PC is Online", isOn: $config.autoSyncOnOpen)
                    Toggle("Sync on Wi-Fi Only", isOn: $config.wifiOnlySync)
                    Toggle("Keep Alive When Screen Locked", isOn: $config.keepAliveWhileSyncing)
                }

                if config.vaultPin != nil {
                    Section("Private Vault Security") {
                        Button("Clear Saved Face ID PIN", role: .destructive) {
                            config.vaultPin = nil
                        }
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        onSaved()
                        dismiss()
                    }
                    .fontWeight(.bold)
                }
            }
        }
        .preferredColorScheme(config.appearance.colorScheme)
    }

    private func testConnection() async {
        isTesting = true
        testStatus = nil
        do {
            let h = try await APIClient.shared.health()
            testStatus = "Online (\(h.hostname ?? "PC"))"
            onSaved()
        } catch {
            testStatus = "Offline"
        }
        isTesting = false
    }
}