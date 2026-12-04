import SwiftUI
import AVKit
import Photos

struct LibraryView: View {
    let pcOnline: Bool
    @Binding var externalSearchQuery: String

    @ObservedObject var config = AppConfig.shared
    @State private var items: [MediaItem] = []
    @State private var total = 0
    @State private var sources: [SourceFolder] = []
    @State private var selectedSource = "All"
    @State private var mediaType = "all"
    @State private var searchText = ""
    @State private var semanticMode = true
    @State private var gridColumns = 3

    @State private var isLoading = false
    @State private var isLoadingMore = false
    @State private var hasMore = true

    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showDeleteConfirm = false

    @State private var lightboxItem: MediaItem? = nil
    @FocusState private var searchFocused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !pcOnline {
                    offlineBanner
                } else {
                    controlsHeader
                    mediaGrid
                }
            }
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("PC Library")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 12) {
                        Button {
                            searchFocused = false
                            withAnimation(.spring(response: 0.25)) {
                                gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                            }
                        } label: {
                            Image(systemName: gridColumns == 2 ? "square.grid.2x2" : (gridColumns == 3 ? "square.grid.3x3" : "rectangle.grid.3x2"))
                                .foregroundStyle(Color.lvIndigo)
                        }

                        Button(selectMode ? "Done" : "Select") {
                            searchFocused = false
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            selectMode.toggle()
                            if !selectMode { selectedIds.removeAll() }
                        }
                        .font(.subheadline.weight(.semibold))
                    }
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") {
                        searchFocused = false
                    }
                    .fontWeight(.semibold)
                }
            }
            .confirmationDialog("Delete \(selectedIds.count) item(s)?", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
                Button("Delete Permanently from PC Disk", role: .destructive) {
                    Task { await deleteSelected(fromDisk: true) }
                }
                Button("Remove from App Only (Keep on PC)") {
                    Task { await deleteSelected(fromDisk: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .fullScreenCover(item: $lightboxItem) { item in
                MediaLightboxView(
                    items: items,
                    initialItem: item,
                    onDeleted: { deletedId in
                        items.removeAll { $0.id == deletedId }
                        total = max(0, total - 1)
                    }
                )
            }
            .task {
                if !externalSearchQuery.isEmpty {
                    searchText = externalSearchQuery
                    semanticMode = true
                    externalSearchQuery = ""
                }
                await loadSources()
                await loadPage(reset: true)
            }
            .onChange(of: externalSearchQuery) { _, newVal in
                guard !newVal.isEmpty else { return }
                searchText = newVal
                semanticMode = true
                externalSearchQuery = ""
                Task { await loadPage(reset: true) }
            }
        }
    }

    private var offlineBanner: some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "wifi.slash")
                .font(.system(size: 40))
                .foregroundStyle(Color.lvMuted)
            Text("PC is Offline")
                .font(.headline)
                .foregroundStyle(Color.lvText)
            Text("Connect Tailscale and wake your Windows PC to browse your library.")
                .font(.caption)
                .foregroundStyle(Color.lvMuted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 40)
            Spacer()
        }
    }

    private var controlsHeader: some View {
        VStack(spacing: 10) {
            // Search Bar
            HStack(spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: semanticMode ? "sparkles" : "magnifyingglass")
                        .foregroundStyle(semanticMode ? Color.lvIndigo : Color.lvMuted)
                    TextField(semanticMode ? "AI Search: \"beach\", \"dog\", \"receipt\"..." : "Search filename...", text: $searchText)
                        .font(.subheadline)
                        .foregroundStyle(Color.lvText)
                        .focused($searchFocused)
                        .submitLabel(.search)
                        .onSubmit {
                            searchFocused = false
                            Task { await loadPage(reset: true) }
                        }
                    if !searchText.isEmpty {
                        Button {
                            searchText = ""
                            searchFocused = false
                            Task { await loadPage(reset: true) }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(Color.lvMuted)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))

                Button {
                    searchFocused = false
                    semanticMode.toggle()
                    if !searchText.isEmpty {
                        Task { await loadPage(reset: true) }
                    }
                } label: {
                    Text(semanticMode ? "AI" : "Text")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(semanticMode ? Color.lvIndigo : Color.lvSurface)
                        .foregroundStyle(semanticMode ? .white : Color.lvText)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(.horizontal, 14)

            // Type Picker
            Picker("Type", selection: $mediaType) {
                Text("All").tag("all")
                Text("Photos").tag("photo")
                Text("Videos").tag("video")
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 14)
            .onChange(of: mediaType) { _, _ in
                searchFocused = false
                Task { await loadPage(reset: true) }
            }

            // Sleek Folder Selector Dropdown + Sort Order Selector
            HStack(spacing: 10) {
                Menu {
                    Button {
                        selectedSource = "All"
                        Task { await loadPage(reset: true) }
                    } label: {
                        Label("All Folders", systemImage: selectedSource == "All" ? "checkmark" : "folder")
                    }
                    Divider()
                    ForEach(sources) { src in
                        Button {
                            selectedSource = src.sourceLabel
                            Task { await loadPage(reset: true) }
                        } label: {
                            Label("\(src.sourceLabel) (\(src.count))", systemImage: selectedSource == src.sourceLabel ? "checkmark" : "folder.fill")
                        }
                    }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "folder.fill")
                            .font(.caption)
                            .foregroundStyle(Color.lvIndigo)
                        Text(selectedSource == "All" ? "All Folders" : selectedSource)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .frame(maxWidth: .infinity)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }

                Menu {
                    ForEach(MediaSort.allCases) { option in
                        Button {
                            config.librarySort = option
                            Task { await loadPage(reset: true) }
                        } label: {
                            Label(option.label, systemImage: config.librarySort == option ? "checkmark" : option.icon)
                        }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.up.arrow.down")
                            .font(.caption)
                            .foregroundStyle(Color.lvIndigo)
                        Text(config.librarySort.shortLabel)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Image(systemName: "chevron.down")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(.horizontal, 14)

            if selectMode {
                HStack {
                    Text("\(selectedIds.count) selected")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvIndigo)
                    Spacer()
                    Button("Hide to Vault") {
                        Task { await hideSelectedToVault() }
                    }
                    .font(.caption.weight(.semibold))
                    .disabled(selectedIds.isEmpty)

                    Button("Delete") {
                        showDeleteConfirm = true
                    }
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvRose)
                    .disabled(selectedIds.isEmpty)
                    .padding(.leading, 10)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Color.lvIndigo.opacity(0.14))
            }
        }
        .padding(.top, 8)
        .padding(.bottom, 8)
    }

    private var mediaGrid: some View {
        ScrollView {
            if isLoading && items.isEmpty {
                ProgressView("Loading library...")
                    .padding(.top, 60)
            } else if items.isEmpty {
                VStack(spacing: 10) {
                    Image(systemName: "photo.on.rectangle.angled")
                        .font(.system(size: 36))
                        .foregroundStyle(Color.lvMuted)
                    Text("No photos or videos found")
                        .font(.subheadline)
                        .foregroundStyle(Color.lvMuted)
                }
                .padding(.top, 80)
            } else {
                let cols = Array(repeating: GridItem(.flexible(), spacing: 3), count: gridColumns)
                LazyVGrid(columns: cols, spacing: 3) {
                    ForEach(items) { item in
                        gridCell(item)
                            .onAppear {
                                if item.id == items.last?.id, hasMore, !isLoadingMore {
                                    Task { await loadPage(reset: false) }
                                }
                            }
                    }
                }
                .padding(.horizontal, 2)

                if isLoadingMore {
                    ProgressView()
                        .padding(.vertical, 20)
                }
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .onTapGesture {
            if searchFocused { searchFocused = false }
        }
        .refreshable {
            await loadSources()
            await loadPage(reset: true)
        }
    }

    private func gridCell(_ item: MediaItem) -> some View {
        let checked = selectedIds.contains(item.id)
        return Rectangle()
            .fill(Color.lvSurface)
            .aspectRatio(1, contentMode: .fit)
            .overlay(
                AuthAsyncImage(pathOrURL: item.thumbUrl)
            )
            .clipped()
            .overlay(alignment: .topTrailing) {
                if item.mediaType == "video" {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.white)
                        .shadow(radius: 3)
                        .padding(5)
                } else if item.hasLiveVideo == true {
                    Image(systemName: "livephoto")
                        .font(.system(size: 13))
                        .foregroundStyle(.yellow)
                        .shadow(radius: 3)
                        .padding(5)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if (config.librarySort == .largest || config.librarySort == .smallest),
                   let sz = item.fileSize, sz > 0 {
                    Text(ByteFormat.string(sz))
                        .font(.system(size: 9, weight: .bold))
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(.black.opacity(0.72))
                        .foregroundStyle(Color.lvCyan)
                        .clipShape(Capsule())
                        .padding(4)
                }
            }
            .overlay(alignment: .topLeading) {
                if selectMode {
                    Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20))
                        .foregroundStyle(checked ? Color.lvIndigo : .white.opacity(0.85))
                        .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.35)))
                        .padding(6)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: 2)
                    .stroke(checked ? Color.lvIndigo : Color.clear, lineWidth: 3)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                searchFocused = false
                if selectMode {
                    if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                } else {
                    lightboxItem = item
                }
            }
    }

    private func loadSources() async {
        if let res = try? await APIClient.shared.listSources() {
            sources = res.sources
        }
    }

    private func loadPage(reset: Bool) async {
        if reset {
            isLoading = true
            hasMore = true
        } else {
            isLoadingMore = true
        }

        let offset = reset ? 0 : items.count
        let isSemantic = semanticMode && !searchText.trimmingCharacters(in: .whitespaces).isEmpty

        do {
            let res = try await APIClient.shared.listMedia(
                mediaType: mediaType,
                sourceLabel: selectedSource,
                query: searchText.isEmpty ? nil : searchText,
                semantic: isSemantic,
                sort: config.librarySort,
                limit: 120,
                offset: isSemantic ? 0 : offset
            )
            if reset {
                items = res.items
            } else {
                let existing = Set(items.map { $0.id })
                items.append(contentsOf: res.items.filter { !existing.contains($0.id) })
            }
            total = res.total
            hasMore = !isSemantic && items.count < res.total && !res.items.isEmpty
        } catch {
            // ignore transient errors
        }

        isLoading = false
        isLoadingMore = false
    }

    private func deleteSelected(fromDisk: Bool) async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        if (try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: fromDisk)) != nil {
            items.removeAll { selectedIds.contains($0.id) }
            total = max(0, total - ids.count)
            selectedIds.removeAll()
            selectMode = false
        }
    }

    private func hideSelectedToVault() async {
        let ids = Array(selectedIds)
        for id in ids {
            try? await APIClient.shared.hideMediaItem(id: id)
        }
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }
}

// MARK: - Native Full-Screen Lightbox
struct MediaLightboxView: View {
    let items: [MediaItem]
    let initialItem: MediaItem
    var vaultToken: String? = nil
    let onDeleted: (Int) -> Void
    var onVaultReviewed: ((Int, String) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @State private var currentId: Int
    @State private var playingLive = false
    @State private var useHLS = false
    @State private var showDeleteAlert = false
    @State private var saveToast: String? = nil

    init(
        items: [MediaItem],
        initialItem: MediaItem,
        vaultToken: String? = nil,
        onDeleted: @escaping (Int) -> Void,
        onVaultReviewed: ((Int, String) -> Void)? = nil
    ) {
        self.items = items
        self.initialItem = initialItem
        self.vaultToken = vaultToken
        self.onDeleted = onDeleted
        self.onVaultReviewed = onVaultReviewed
        _currentId = State(initialValue: initialItem.id)
    }

    private var currentItem: MediaItem {
        items.first(where: { $0.id == currentId }) ?? initialItem
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            TabView(selection: $currentId) {
                ForEach(items) { item in
                    lightboxPage(item)
                        .tag(item.id)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .onChange(of: currentId) { _, _ in
                playingLive = false
                useHLS = Self.needsHLSByExtension(currentItem.filename)
            }
            .onAppear {
                useHLS = Self.needsHLSByExtension(currentItem.filename)
            }

            // Top & Bottom Overlay Controls
            VStack {
                HStack {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(11)
                            .background(.ultraThinMaterial)
                            .clipShape(Circle())
                    }

                    Spacer()

                    if currentItem.hasLiveVideo == true {
                        Button {
                            playingLive.toggle()
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "livephoto")
                                Text(playingLive ? "Live ON" : "Live")
                            }
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(playingLive ? Color.yellow : Color.white.opacity(0.15))
                            .foregroundStyle(playingLive ? .black : .yellow)
                            .clipShape(Capsule())
                        }
                    }

                    if currentItem.mediaType == "video" {
                        Button {
                            useHLS.toggle()
                        } label: {
                            Text(useHLS ? "HLS: ON" : "Direct")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(useHLS ? Color.lvIndigo : Color.white.opacity(0.15))
                                .foregroundStyle(.white)
                                .clipShape(Capsule())
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)

                Spacer()

                if let msg = saveToast {
                    Text(msg)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .padding(.bottom, 8)
                }

                // Bottom Action Bar
                HStack(spacing: 22) {
                    Button {
                        Task { await saveToiPhone() }
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: "square.and.arrow.down")
                            Text("Save").font(.caption2)
                        }
                    }

                    if currentItem.mediaType == "photo" {
                        Button {
                            Task { await copyImage() }
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: "doc.on.doc")
                                Text("Copy").font(.caption2)
                            }
                        }
                    }

                    if vaultToken == nil {
                        Button {
                            Task {
                                try? await APIClient.shared.hideMediaItem(id: currentItem.id)
                                onDeleted(currentItem.id)
                                dismiss()
                            }
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: "lock.fill")
                                Text("Hide").font(.caption2)
                            }
                        }
                    } else {
                        if currentItem.vaultReviewStatus == "pending" {
                            Button {
                                onVaultReviewed?(currentItem.id, "confirm_private")
                                dismiss()
                            } label: {
                                VStack(spacing: 4) {
                                    Image(systemName: "lock.shield.fill")
                                    Text("Keep").font(.caption2)
                                }
                                .foregroundStyle(Color.lvAmber)
                            }
                        }

                        Button {
                            onVaultReviewed?(currentItem.id, "mark_safe")
                            dismiss()
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: "checkmark.shield.fill")
                                Text("Safe").font(.caption2)
                            }
                            .foregroundStyle(Color.lvEmerald)
                        }
                    }

                    Button(role: .destructive) {
                        showDeleteAlert = true
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: "trash")
                            Text("Delete").font(.caption2)
                        }
                        .foregroundStyle(.red)
                    }
                }
                .font(.system(size: 18))
                .foregroundStyle(.white)
                .padding(.horizontal, 24)
                .padding(.vertical, 12)
                .background(.ultraThinMaterial)
                .clipShape(Capsule())
                .padding(.bottom, 16)
            }
        }
        .confirmationDialog("Delete from PC?", isPresented: $showDeleteAlert, titleVisibility: .visible) {
            Button("Delete Permanently from PC Disk", role: .destructive) {
                Task {
                    try? await APIClient.shared.deleteMedia(ids: [currentItem.id], deleteFromDisk: true)
                    onDeleted(currentItem.id)
                    dismiss()
                }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder
    private func lightboxPage(_ item: MediaItem) -> some View {
        if item.mediaType == "video" {
            AuthenticatedVideoView(
                pathOrURL: item.fileUrl ?? "",
                hlsInitPath: vaultToken != nil ? "/api/vault/hls/\(item.id)" : "/api/media/\(item.id)/hls",
                useHLS: item.id == currentItem.id && useHLS,
                vaultToken: vaultToken
            )
            .padding(.vertical, 64)
        } else if playingLive, item.id == currentItem.id, let livePath = item.liveVideoUrl {
            AuthenticatedVideoView(
                pathOrURL: livePath,
                hlsInitPath: nil,
                useHLS: false,
                vaultToken: vaultToken
            )
            .padding(.vertical, 64)
        } else {
            let sep = (item.fileUrl ?? "").contains("?") ? "&" : "?"
            AuthAsyncImage(pathOrURL: "\(item.fileUrl ?? "")\(sep)web=1", vaultToken: vaultToken, contentMode: .fit)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onLongPressGesture(minimumDuration: 0.25) {
                    if item.hasLiveVideo == true {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        playingLive = true
                    }
                }
        }
    }

    private func copyImage() async {
        guard let filePath = currentItem.fileUrl else { return }
        let sep = filePath.contains("?") ? "&" : "?"
        if let img = await APIClient.shared.loadImage(pathOrURL: "\(filePath)\(sep)web=1", vaultToken: vaultToken) {
            UIPasteboard.general.image = img
            saveToast = "Copied to clipboard!"
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            saveToast = nil
        }
    }

    private func saveToiPhone() async {
        guard let filePath = currentItem.fileUrl else { return }
        if currentItem.mediaType == "video" {
            saveToast = "Downloading video..."
            do {
                let ext = (currentItem.filename as NSString).pathExtension
                let tempURL = try await APIClient.shared.downloadToTemp(
                    pathOrURL: filePath,
                    vaultToken: vaultToken,
                    fileExtension: ext.isEmpty ? "mp4" : ext
                )
                defer { try? FileManager.default.removeItem(at: tempURL) }

                try await PHPhotoLibrary.shared().performChanges {
                    PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: tempURL)
                }
                saveToast = "Video saved to iPhone Photos!"
            } catch {
                saveToast = "Could not save video: \(error.localizedDescription)"
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            saveToast = nil
            return
        }

        let sep = filePath.contains("?") ? "&" : "?"
        if let img = await APIClient.shared.loadImage(pathOrURL: "\(filePath)\(sep)web=1", vaultToken: vaultToken) {
            UIImageWriteToSavedPhotosAlbum(img, nil, nil, nil)
            saveToast = "Saved to iPhone Photos!"
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            saveToast = nil
        }
    }

    private static func needsHLSByExtension(_ filename: String) -> Bool {
        let lower = filename.lowercased()
        return ["mkv", "avi", "wmv", "flv", "ts", "mts", "webm"].contains { lower.hasSuffix(".\($0)") }
    }
}

// MARK: - Authenticated AVPlayer Wrapper (Direct Range + HLS Transcode)
struct AuthenticatedVideoView: View {
    let pathOrURL: String
    var hlsInitPath: String? = nil
    var useHLS: Bool = false
    var vaultToken: String? = nil

    @State private var player: AVPlayer? = nil
    @State private var errorMsg: String? = nil

    var body: some View {
        ZStack {
            if let errorMsg {
                VStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.largeTitle)
                        .foregroundStyle(Color.lvAmber)
                    Text(errorMsg)
                        .font(.caption)
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 28)
                }
            } else if let player {
                VideoPlayer(player: player)
                    .onDisappear {
                        player.pause()
                    }
            } else {
                ProgressView("Loading video...")
                    .tint(.white)
                    .foregroundStyle(.white)
            }
        }
        .task(id: "\(pathOrURL)|\(useHLS)") {
            player?.pause()
            player = nil
            errorMsg = nil

            do {
                let streamURL: URL?
                if useHLS, let hlsPath = hlsInitPath {
                    let res: HLSStartResponse = try await APIClient.shared.request(
                        hlsPath,
                        method: "POST",
                        vaultToken: vaultToken,
                        timeout: 90
                    )
                    streamURL = APIClient.shared.authenticatedURL(for: res.playlistUrl, vaultToken: vaultToken)
                } else {
                    streamURL = APIClient.shared.authenticatedURL(for: pathOrURL, vaultToken: vaultToken)
                }

                guard let url = streamURL else {
                    errorMsg = "Invalid stream URL"
                    return
                }
                let headers = APIClient.shared.authHeaders(vaultToken: vaultToken, contentType: nil)
                let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
                let item = AVPlayerItem(asset: asset)
                let avPlayer = AVPlayer(playerItem: item)
                self.player = avPlayer
                avPlayer.play()
            } catch {
                errorMsg = error.localizedDescription
            }
        }
    }
}