import SwiftUI
import Photos

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("lv_active_profile_id") private var activeProfileId: Int = 1
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared

    let onOpenQR: () -> Void
    let onSaved: () -> Void

    @State private var testStatus: String? = nil
    @State private var isTesting = false
    @State private var pcReachable = false
    @State private var showSpaceCleanup = false
    @State private var showStats = false
    @State private var showBackupAlbums = false
    @State private var showResetSyncConfirm = false

    // Profiles, Automation, Shares, Excluded Folders
    @State private var profiles: [UserProfile] = []
    @State private var showProfilesSheet = false
    @State private var showWorkflowsSheet = false
    @State private var showShareLinksSheet = false
    @State private var showExcludedFoldersSheet = false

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

                if !profiles.isEmpty {
                    Section("Family Profile") {
                        Picker("Active Profile", selection: $activeProfileId) {
                            ForEach(profiles) { prof in
                                HStack {
                                    Circle()
                                        .fill(Color(hex: prof.avatarColor))
                                        .frame(width: 8, height: 8)
                                    Text(prof.name + (prof.isAdmin ? " (Owner)" : ""))
                                }
                                .tag(prof.id)
                            }
                        }

                        Button {
                            showProfilesSheet = true
                        } label: {
                            HStack {
                                Text("Manage Profiles")
                                    .foregroundStyle(Color.lvText)
                                Spacer()
                                Text("\(profiles.count) Profile(s)")
                                    .font(.caption)
                                    .foregroundStyle(Color.lvIndigo)
                                Image(systemName: "chevron.right")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                        }
                    }
                }

                Section("Library Display") {
                    Toggle("Group by Date & Floating Bar", isOn: $config.showTimelineGrouping)
                    Toggle("Show \"On This Day\" Memories", isOn: $config.showMemories)
                }

                Section("Storage & Cleanup") {
                    Button {
                        showSpaceCleanup = true
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "internaldrive.fill")
                                .font(.title3)
                                .foregroundStyle(Color.lvEmerald)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Free Up iPhone Space")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("Hash-verified cleanup • Protects your \"Keep on iPhone\" folder")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                                .foregroundStyle(Color.lvMuted)
                        }
                    }

                    Button {
                        showStats = true
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "chart.bar.fill")
                                .font(.title3)
                                .foregroundStyle(Color.lvIndigo)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Storage & Media Stats")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("iPhone & PC photo/video sizes and drive space")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                                .foregroundStyle(Color.lvMuted)
                        }
                    }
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
                        TextField("My iPhone", text: $config.deviceName)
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
                    Toggle("Upload 4K Videos Only While Charging", isOn: $config.videosOnlyWhileCharging)
                    Toggle("Pause Sync Below 20% Battery", isOn: $config.pauseSyncBelow20Battery)
                    Toggle("Skip Screenshots During Backup", isOn: $config.skipScreenshotsOnBackup)

                    Button {
                        showBackupAlbums = true
                    } label: {
                        HStack {
                            Text("Albums to Back Up")
                                .foregroundStyle(Color.lvText)
                            Spacer()
                            Text(config.selectedBackupAlbumIds.isEmpty
                                 ? "All Photos & Videos"
                                 : "\(config.selectedBackupAlbumIds.count) Selected")
                                .font(.caption)
                                .foregroundStyle(Color.lvIndigo)
                            Image(systemName: "chevron.right")
                                .font(.caption2)
                                .foregroundStyle(Color.lvMuted)
                        }
                    }
                }

                if pcReachable {
                    Section("Advanced Management") {
                        Button {
                            showWorkflowsSheet = true
                        } label: {
                            HStack {
                                Label("Automation Rules", systemImage: "gearshape.2")
                                    .foregroundStyle(Color.lvText)
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(Color.lvMuted)
                            }
                        }

                        Button {
                            showShareLinksSheet = true
                        } label: {
                            HStack {
                                Label("Share & Request Links", systemImage: "link")
                                    .foregroundStyle(Color.lvText)
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(Color.lvMuted)
                            }
                        }

                        Button {
                            showExcludedFoldersSheet = true
                        } label: {
                            HStack {
                                Label("Excluded Folders (Adult / Hidden)", systemImage: "shield.slash")
                                    .foregroundStyle(Color.lvText)
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(Color.lvMuted)
                            }
                        }
                    }
                }

                Section {
                    Button {
                        dismiss()
                        Task {
                            await syncManager.verifyPCBackupsAndResync(autoStartSync: true)
                            onSaved()
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "checkmark.shield.fill")
                                .font(.title3)
                                .foregroundStyle(Color.lvPrimary)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Verify PC Backups & Re-Sync")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("Checks if files still exist on PC disk and uploads anything missing")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                        }
                    }
                    .disabled(!config.isConfigured || syncManager.isScanningLibrary)

                    Button(role: .destructive) {
                        showResetSyncConfirm = true
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "arrow.counterclockwise.circle.fill")
                                .font(.title3)
                                .foregroundStyle(Color.lvRose)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Reset Sync & Re-Backup Everything")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvRose)
                                Text("Use if you deleted your PC folder, lost a drive, or switched PCs")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                        }
                    }
                    .disabled(!config.isConfigured || syncManager.isScanningLibrary)
                } header: {
                    Text("Backup Recovery")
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
            .confirmationDialog(
                "Reset PC sync state and re-verify your entire library?",
                isPresented: $showResetSyncConfirm,
                titleVisibility: .visible
            ) {
                Button("Verify Disk & Re-Backup Missing Files", role: .destructive) {
                    dismiss()
                    Task {
                        await syncManager.resetPCAndForceFullRebackup(autoStartSync: true)
                        onSaved()
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .sheet(isPresented: $showSpaceCleanup) {
                SpaceCleanupSheet()
            }
            .sheet(isPresented: $showStats) {
                StatsView(pcOnline: pcReachable)
            }
            .sheet(isPresented: $showBackupAlbums) {
                BackupAlbumsSheet()
            }
            .sheet(isPresented: $showProfilesSheet) {
                FamilyProfilesSheet(profiles: $profiles, activeProfileId: $activeProfileId)
            }
            .sheet(isPresented: $showWorkflowsSheet) {
                WorkflowsSheet()
            }
            .sheet(isPresented: $showShareLinksSheet) {
                ShareLinksSheet()
            }
            .sheet(isPresented: $showExcludedFoldersSheet) {
                ExcludedFoldersSheet()
            }
            .task {
                if config.isConfigured {
                    do {
                        _ = try await APIClient.shared.health()
                        pcReachable = true
                        if let profRes = try? await APIClient.shared.listProfiles() {
                            profiles = profRes.profiles
                        }
                    } catch {
                        pcReachable = false
                    }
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
            pcReachable = true
            testStatus = "Online (\(h.hostname ?? "PC"))"
            if let profRes = try? await APIClient.shared.listProfiles() {
                profiles = profRes.profiles
            }
            onSaved()
        } catch {
            pcReachable = false
            testStatus = "Offline"
        }
        isTesting = false
    }
}

// MARK: - Color Hex Extension
private extension Color {
    init(hex: String) {
        let clean = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: clean).scanHexInt64(&int)
        let r, g, b: UInt64
        switch clean.count {
        case 6:
            (r, g, b) = ((int >> 16) & 0xFF, (int >> 8) & 0xFF, int & 0xFF)
        default:
            (r, g, b) = (59, 130, 246)
        }
        self.init(red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255)
    }
}

// MARK: - Family Profiles Sheet
private struct FamilyProfilesSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var profiles: [UserProfile]
    @Binding var activeProfileId: Int

    @State private var newName = ""
    @State private var isCreating = false

    var body: some View {
        NavigationStack {
            List {
                Section("Active Profiles") {
                    ForEach(profiles) { prof in
                        HStack {
                            Circle()
                                .fill(Color(hex: prof.avatarColor))
                                .frame(width: 12, height: 12)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(prof.name + (prof.isAdmin ? " (Owner)" : ""))
                                    .font(.subheadline.weight(.semibold))
                                if prof.id == activeProfileId {
                                    Text("Active on this iPhone")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvPrimary)
                                }
                            }
                            Spacer()
                            if prof.id == activeProfileId {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(Color.lvPrimary)
                            }
                        }
                        .contentShape(Rectangle())
                        .onTapGesture {
                            activeProfileId = prof.id
                        }
                        .swipeActions(edge: .trailing) {
                            if !prof.isAdmin {
                                Button("Delete", role: .destructive) {
                                    Task {
                                        try? await APIClient.shared.deleteProfile(id: prof.id)
                                        if let pRes = try? await APIClient.shared.listProfiles() {
                                            profiles = pRes.profiles
                                            if activeProfileId == prof.id {
                                                activeProfileId = 1
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Section("Add Family Member") {
                    HStack {
                        TextField("Name", text: $newName)
                        Button("Add") {
                            let clean = newName.trimmingCharacters(in: .whitespaces)
                            guard !clean.isEmpty else { return }
                            Task {
                                isCreating = true
                                _ = try? await APIClient.shared.createProfile(name: clean)
                                newName = ""
                                if let pRes = try? await APIClient.shared.listProfiles() {
                                    profiles = pRes.profiles
                                }
                                isCreating = false
                            }
                        }
                        .fontWeight(.bold)
                        .disabled(isCreating || newName.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .navigationTitle("Family Profiles")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.bold)
                }
            }
        }
    }
}

// MARK: - Automation Workflows Sheet
private struct WorkflowsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var workflows: [AutomationRule] = []
    @State private var ruleName = ""
    @State private var filenameContains = ""
    @State private var actionType = "archive"
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            List {
                Section("Active Rules") {
                    if isLoading {
                        ProgressView()
                    } else if workflows.isEmpty {
                        Text("No automation rules configured.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                    } else {
                        ForEach(workflows) { w in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(w.name)
                                    .font(.subheadline.weight(.semibold))
                                Text("When filename contains \"\(w.condition["filename_contains"] ?? "")\" → \(w.action["type"]?.capitalized ?? "")")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            .swipeActions(edge: .trailing) {
                                Button("Delete", role: .destructive) {
                                    Task {
                                        try? await APIClient.shared.deleteWorkflow(id: w.id)
                                        await loadWorkflows()
                                    }
                                }
                            }
                        }
                    }
                }

                Section("New Rule") {
                    TextField("Rule Name (e.g. Archive Screenshots)", text: $ruleName)
                    TextField("Filename contains (e.g. Screenshot)", text: $filenameContains)
                    Picker("Action", selection: $actionType) {
                        Text("Archive").tag("archive")
                        Text("Move to Private Vault").tag("move_to_vault")
                    }
                    Button("Add Rule") {
                        let cleanName = ruleName.trimmingCharacters(in: .whitespaces)
                        guard !cleanName.isEmpty else { return }
                        Task {
                            try? await APIClient.shared.createWorkflow(
                                name: cleanName,
                                filenameContains: filenameContains.trimmingCharacters(in: .whitespaces),
                                actionType: actionType
                            )
                            ruleName = ""
                            filenameContains = ""
                            await loadWorkflows()
                        }
                    }
                    .fontWeight(.bold)
                    .disabled(ruleName.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .navigationTitle("Automation Rules")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.bold)
                }
            }
            .task {
                await loadWorkflows()
            }
        }
    }

    private func loadWorkflows() async {
        isLoading = true
        if let res = try? await APIClient.shared.listWorkflows() {
            workflows = res.workflows
        }
        isLoading = false
    }
}

// MARK: - Share Links & Requests Sheet
private struct ShareLinksSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var shares: [ShareLinkItem] = []
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            List {
                if isLoading {
                    ProgressView()
                } else if shares.isEmpty {
                    Text("No active share links or photo requests.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                } else {
                    ForEach(shares) { s in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(s.title)
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                if s.isPhotoRequest {
                                    Text("Request (\(s.uploadCount))")
                                        .font(.system(size: 10, weight: .bold))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Color.lvCyan.opacity(0.18))
                                        .foregroundStyle(Color.lvCyan)
                                        .clipShape(Capsule())
                                }
                            }
                            Text("/share/\(s.token.prefix(12))...")
                                .font(.caption2.monospaced())
                                .foregroundStyle(Color.lvPrimary)
                        }
                        .contentShape(Rectangle())
                        .onTapGesture {
                            if let base = try? APIClient.shared.baseURL() {
                                UIPasteboard.general.string = "\(base)/share/\(s.token)"
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Delete", role: .destructive) {
                                Task {
                                    try? await APIClient.shared.deleteShare(id: s.id)
                                    await loadShares()
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Share Links")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.bold)
                }
            }
            .task {
                await loadShares()
            }
        }
    }

    private func loadShares() async {
        isLoading = true
        if let res = try? await APIClient.shared.listShares() {
            shares = res.shares
        }
        isLoading = false
    }
}

// MARK: - Excluded Folders Sheet
private struct ExcludedFoldersSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var folders: [ExcludedFolder] = []
    @State private var newPath = ""
    @State private var newLabel = ""
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            List {
                Section("Never Show in App") {
                    if isLoading {
                        ProgressView()
                    } else if folders.isEmpty {
                        Text("No excluded folders. Add paths to permanently hide adult or private directories from Photos, Movies, Series & Anime.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                    } else {
                        ForEach(folders) { ef in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(ef.label)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvRose)
                                Text(ef.path)
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                                    .lineLimit(1)
                            }
                            .swipeActions(edge: .trailing) {
                                Button("Delete", role: .destructive) {
                                    Task {
                                        try? await APIClient.shared.removeExcludedFolder(id: ef.id)
                                        await loadFolders()
                                    }
                                }
                            }
                        }
                    }
                }

                Section("Add Excluded PC Folder") {
                    TextField("PC Path (e.g. D:\\Downloads\\Private)", text: $newPath)
                    TextField("Label (optional)", text: newLabel.isEmpty ? Binding.constant("") : $newLabel)
                    Button("Exclude Folder") {
                        let clean = newPath.trimmingCharacters(in: .whitespaces)
                        guard !clean.isEmpty else { return }
                        Task {
                            try? await APIClient.shared.addExcludedFolder(
                                path: clean,
                                label: newLabel.trimmingCharacters(in: .whitespaces).isEmpty ? nil : newLabel,
                                createIfMissing: true
                            )
                            newPath = ""
                            newLabel = ""
                            await loadFolders()
                        }
                    }
                    .fontWeight(.bold)
                    .foregroundStyle(Color.lvRose)
                    .disabled(newPath.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .navigationTitle("Excluded Folders")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.bold)
                }
            }
            .task {
                await loadFolders()
            }
        }
    }

    private func loadFolders() async {
        isLoading = true
        if let res = try? await APIClient.shared.listExcludedFolders() {
            folders = res.folders
        }
        isLoading = false
    }
}

// MARK: - Album-Selective Backup Picker Sheet
private struct BackupAlbumsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var config = AppConfig.shared
    @ObservedObject var syncManager = PhotoSyncManager.shared

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button {
                        config.selectedBackupAlbumIds.removeAll()
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("All Photos & Videos (Full Library)")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("Back up your entire Camera Roll")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            Spacer()
                            if config.selectedBackupAlbumIds.isEmpty {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(Color.lvIndigo)
                            }
                        }
                    }
                }

                Section("Or Select Specific Albums") {
                    if syncManager.userAlbums.isEmpty {
                        Text("No custom albums found in Apple Photos.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                    } else {
                        ForEach(syncManager.userAlbums) { album in
                            let selected = config.selectedBackupAlbumIds.contains(album.id)
                            Button {
                                if selected {
                                    config.selectedBackupAlbumIds.remove(album.id)
                                } else {
                                    config.selectedBackupAlbumIds.insert(album.id)
                                }
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(album.title)
                                            .font(.subheadline)
                                            .foregroundStyle(Color.lvText)
                                        Text("\(album.count) items")
                                            .font(.caption2)
                                            .foregroundStyle(Color.lvMuted)
                                    }
                                    Spacer()
                                    Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(selected ? Color.lvIndigo : Color.lvMuted)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Albums to Back Up")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .task {
                syncManager.loadUserAlbums()
            }
        }
    }
}

// MARK: - Hash-Verified Space Cleanup Sheet + "Keep on iPhone" Protected Folder
struct SpaceCleanupSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var syncManager = PhotoSyncManager.shared
    @ObservedObject var config = AppConfig.shared

    @State private var activeTab = "cleanup" // "cleanup" | "kept"
    @State private var selectedIds: Set<String> = []
    @State private var showConfirmDelete = false

    private var selectedBytes: Int64 {
        syncManager.verifiedCleanupAssets
            .filter { selectedIds.contains($0.id) }
            .reduce(0) { $0 + $1.fileSize }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Picker("View", selection: $activeTab) {
                    Text("Can Free Up (\(syncManager.verifiedCleanupAssets.count))").tag("cleanup")
                    Text("Keep Folder (\(syncManager.keptOnPhoneAssets.count))").tag("kept")
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)

                if activeTab == "cleanup" {
                    cleanupTabContent
                } else {
                    keptFolderTabContent
                }
            }
            .padding(.top, 8)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Free Up iPhone Space")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .confirmationDialog(
                "Remove \(selectedIds.count) verified item(s) from iPhone Photos?",
                isPresented: $showConfirmDelete,
                titleVisibility: .visible
            ) {
                Button("Delete from iPhone (Keep on PC)", role: .destructive) {
                    Task {
                        _ = await syncManager.deleteVerifiedAssetsFromiPhone(ids: selectedIds)
                        selectedIds.removeAll()
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                await syncManager.scanForVerifiedSpaceCleanup()
            }
        }
    }

    @ViewBuilder
    private var cleanupTabContent: some View {
        HStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(syncManager.cleanupStatusText.isEmpty ? "Checking backed-up items..." : syncManager.cleanupStatusText)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.lvText)
                Text("SHA-256 verified against PC disk. Items in your Keep Folder are excluded.")
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
            }
            Spacer()
        }
        .padding(.horizontal, 16)

        if !syncManager.verifiedCleanupAssets.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Button(selectedIds.count == syncManager.verifiedCleanupAssets.count ? "Deselect All" : "Select All") {
                        if selectedIds.count == syncManager.verifiedCleanupAssets.count {
                            selectedIds.removeAll()
                        } else {
                            selectedIds = Set(syncManager.verifiedCleanupAssets.map { $0.id })
                        }
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Color.lvSurface)
                    .clipShape(Capsule())

                    Button("Select 4K Videos") {
                        selectedIds = Set(syncManager.verifiedCleanupAssets.filter { $0.isVideo }.map { $0.id })
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Color.lvSurface)
                    .clipShape(Capsule())

                    if !selectedIds.isEmpty {
                        Button {
                            let target = selectedIds
                            selectedIds.removeAll()
                            Task {
                                await syncManager.keepAssetsOnPhone(ids: target, saveToApplePhotosAlbum: true)
                            }
                        } label: {
                            Label("Keep Selected on Phone", systemImage: "pin.fill")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(Color.lvIndigo.opacity(0.18))
                                .foregroundStyle(Color.lvIndigo)
                                .clipShape(Capsule())
                        }
                    }
                }
                .padding(.horizontal, 16)
            }
        }

        if syncManager.isScanningCleanup {
            Spacer()
            ProgressView("Verifying backups...")
            Spacer()
        } else if syncManager.verifiedCleanupAssets.isEmpty {
            Spacer()
            VStack(spacing: 10) {
                Image(systemName: "checkmark.shield.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(Color.lvEmerald)
                Text("Nothing to clean up")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.lvText)
                if !syncManager.keptOnPhoneAssets.isEmpty {
                    Text("\(syncManager.keptOnPhoneAssets.count) item(s) safely kept in your Keep Folder.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                }
            }
            Spacer()
        } else {
            List {
                ForEach(syncManager.verifiedCleanupAssets) { item in
                    let checked = selectedIds.contains(item.id)
                    HStack(spacing: 12) {
                        Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                            .font(.title3)
                            .foregroundStyle(checked ? Color.lvEmerald : Color.lvMuted)

                        AssetThumbView(asset: item.asset)
                            .frame(width: 48, height: 48)
                            .clipShape(RoundedRectangle(cornerRadius: 10))

                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.filename)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.lvText)
                                .lineLimit(1)
                            Text("\(item.isVideo ? "Video" : "Photo") • \(ByteFormat.string(item.fileSize))")
                                .font(.caption2)
                                .foregroundStyle(Color.lvMuted)
                        }

                        Spacer()

                        Button {
                            selectedIds.remove(item.id)
                            Task {
                                await syncManager.keepAssetsOnPhone(ids: [item.id], saveToApplePhotosAlbum: true)
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "pin.fill")
                                Text("Keep")
                            }
                            .font(.system(size: 11, weight: .bold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color.lvIndigo.opacity(0.16))
                            .foregroundStyle(Color.lvIndigo)
                            .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    .contentShape(Rectangle())
                    .onTapGesture {
                        if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                    }
                    .listRowBackground(Color.lvCard)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }

        if !selectedIds.isEmpty {
            Button(role: .destructive) {
                showConfirmDelete = true
            } label: {
                HStack {
                    if syncManager.isDeletingCleanup {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: "trash.fill")
                    }
                    Text(syncManager.isDeletingCleanup
                         ? "Verifying & Deleting..."
                         : "Delete \(selectedIds.count) from iPhone (\(ByteFormat.string(selectedBytes)))")
                }
                .font(.subheadline.weight(.bold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(Color.lvRose)
                .foregroundStyle(.white)
                .clipShape(RoundedRectangle(cornerRadius: 16))
            }
            .disabled(syncManager.isDeletingCleanup)
            .padding(.horizontal, 16)
            .padding(.bottom, 10)
        }
    }

    @ViewBuilder
    private var keptFolderTabContent: some View {
        VStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 10) {
                Text("PROTECTED \"KEEP ON IPHONE\" FOLDER")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvIndigo)

                Toggle("Always Protect iPhone Favorites", isOn: $config.protectFavorites)
                    .font(.caption.weight(.semibold))
                    .tint(Color.lvIndigo)
                    .onChange(of: config.protectFavorites) { _, _ in
                        Task { await syncManager.scanForVerifiedSpaceCleanup() }
                    }

                HStack {
                    Text("Also Protect Apple Photos Album")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                    Spacer()
                    Picker("Protected Album", selection: $config.protectedAlbumId) {
                        Text("Keep on iPhone Only").tag("")
                        ForEach(syncManager.userAlbums) { alb in
                            Text("\(alb.title) (\(alb.count))").tag(alb.id)
                        }
                    }
                    .labelsHidden()
                    .pickerStyle(.menu)
                    .onChange(of: config.protectedAlbumId) { _, _ in
                        Task { await syncManager.scanForVerifiedSpaceCleanup() }
                    }
                }

                Text("Items pinned to \"Keep on iPhone\" (and saved to your Apple Photos \"Keep on iPhone\" album) will never be deleted when freeing up space.")
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
            }
            .padding(14)
            .background(Color.lvCard)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .padding(.horizontal, 16)

            if syncManager.keptOnPhoneAssets.isEmpty {
                Spacer()
                VStack(spacing: 10) {
                    Image(systemName: "folder.badge.person.crop")
                        .font(.system(size: 38))
                        .foregroundStyle(Color.lvIndigo)
                    Text("Keep Folder is Empty")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                    Text("Tap \"Keep\" on any photo or video in the Can Free Up tab to keep it permanently on your iPhone.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 36)
                }
                Spacer()
            } else {
                HStack {
                    Text("\(syncManager.keptOnPhoneAssets.count) protected • \(ByteFormat.string(syncManager.keptOnPhoneBytes))")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvIndigo)
                    Spacer()
                }
                .padding(.horizontal, 16)

                List {
                    ForEach(syncManager.keptOnPhoneAssets) { item in
                        HStack(spacing: 12) {
                            AssetThumbView(asset: item.asset)
                                .frame(width: 48, height: 48)
                                .clipShape(RoundedRectangle(cornerRadius: 10))

                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.filename)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                HStack(spacing: 6) {
                                    Text(ByteFormat.string(item.fileSize))
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                    if item.asset.isFavorite && config.protectFavorites {
                                        Label("Favorite", systemImage: "heart.fill")
                                            .font(.system(size: 10, weight: .semibold))
                                            .foregroundStyle(Color.lvRose)
                                    }
                                }
                            }

                            Spacer()

                            if config.protectedAssetIds.contains(item.id) {
                                Button("Unkeep") {
                                    syncManager.unkeepAssetOnPhone(id: item.id)
                                }
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.lvSurface)
                                .foregroundStyle(Color.lvMuted)
                                .clipShape(Capsule())
                            } else {
                                Text("Album")
                                    .font(.system(size: 10, weight: .bold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(Color.lvIndigo.opacity(0.15))
                                    .foregroundStyle(Color.lvIndigo)
                                    .clipShape(Capsule())
                            }
                        }
                        .listRowBackground(Color.lvCard)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        }
    }
}