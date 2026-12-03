import SwiftUI
import AVKit
import Photos

struct LibraryView: View {
    let pcOnline: Bool
    @Binding var externalSearchQuery: String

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
            .background(Color.black.ignoresSafeArea())
            .navigationTitle("PC Library")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 12) {
                        Button {
                            withAnimation(.spring(response: 0.25)) {
                                gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                            }
                        } label: {
                            Image(systemName: gridColumns == 2 ? "square.grid.2x2" : (gridColumns == 3 ? "square.grid.3x3" : "rectangle.grid.3x2"))
                                .foregroundStyle(.indigo)
                        }

                        Button(selectMode ? "Done" : "Select") {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            selectMode.toggle()
                            if !selectMode { selectedIds.removeAll() }
                        }
                        .font(.subheadline.weight(.semibold))
                    }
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
                .foregroundStyle(.secondary)
            Text("PC is Offline")
                .font(.headline)
            Text("Connect Tailscale and wake your Windows PC to browse your library.")
                .font(.caption)
                .foregroundStyle(.secondary)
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
                        .foregroundStyle(semanticMode ? .indigo : .secondary)
                    TextField(semanticMode ? "AI Search: \"beach\", \"dog\", \"receipt\"..." : "Search filename...", text: $searchText)
                        .font(.subheadline)
                        .submitLabel(.search)
                        .onSubmit {
                            Task { await loadPage(reset: true) }
                        }
                    if !searchText.isEmpty {
                        Button {
                            searchText = ""
                            Task { await loadPage(reset: true) }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color(white: 0.11))
                .clipShape(RoundedRectangle(cornerRadius: 14))

                Button {
                    semanticMode.toggle()
                    if !searchText.isEmpty {
                        Task { await loadPage(reset: true) }
                    }
                } label: {
                    Text(semanticMode ? "AI" : "Text")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(semanticMode ? Color.indigo : Color(white: 0.14))
                        .foregroundStyle(.white)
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
                Task { await loadPage(reset: true) }
            }

            // Folder Chips
            if !sources.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        folderChip(label: "All Folders", id: "All")
                        ForEach(sources) { src in
                            folderChip(label: "\(src.sourceLabel) (\(src.count))", id: src.sourceLabel)
                        }
                    }
                    .padding(.horizontal, 14)
                }
            }

            if selectMode {
                HStack {
                    Text("\(selectedIds.count) selected")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.indigo)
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
                    .foregroundStyle(.red)
                    .disabled(selectedIds.isEmpty)
                    .padding(.leading, 10)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Color.indigo.opacity(0.14))
            }
        }
        .padding(.top, 8)
        .padding(.bottom, 8)
    }

    private func folderChip(label: String, id: String) -> some View {
        let active = selectedSource == id
        return Button {
            selectedSource = id
            Task { await loadPage(reset: true) }
        } label: {
            Text(label)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(active ? Color.indigo : Color(white: 0.12))
                .foregroundStyle(active ? .white : .secondary)
                .clipShape(Capsule())
        }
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
                        .foregroundStyle(.secondary)
                    Text("No photos or videos found")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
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
        .refreshable {
            await loadSources()
            await loadPage(reset: true)
        }
    }

    private func gridCell(_ item: MediaItem) -> some View {
        let checked = selectedIds.contains(item.id)
        return GeometryReader { geo in
            ZStack(alignment: .topTrailing) {
                AuthAsyncImage(pathOrURL: item.thumbUrl)
                    .frame(width: geo.size.width, height: geo.size.width)
                    .clipped()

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

                if selectMode {
                    Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20))
                        .foregroundStyle(checked ? .indigo : .white.opacity(0.8))
                        .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.3)))
                        .padding(6)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .overlay(
            RoundedRectangle(cornerRadius: 2)
                .stroke(checked ? Color.indigo : Color.clear, lineWidth: 3)
        )
        .contentShape(Rectangle())
        .onTapGesture {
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

    @Environment(\.dismiss) private var dismiss
    @State private var currentId: Int
    @State private var playingLive = false
    @State private var transcodeVideo = false
    @State private var showDeleteAlert = false
    @State private var saveToast: String? = nil

    init(items: [MediaItem], initialItem: MediaItem, vaultToken: String? = nil, onDeleted: @escaping (Int) -> Void) {
        self.items = items
        self.initialItem = initialItem
        self.vaultToken = vaultToken
        self.onDeleted = onDeleted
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
                transcodeVideo = false
            }

            // Top Overlay Controls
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
                            transcodeVideo.toggle()
                        } label: {
                            Text(transcodeVideo ? "Transcode: ON" : "Direct")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(transcodeVideo ? Color.indigo : Color.white.opacity(0.15))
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
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .padding(.bottom, 8)
                }

                // Bottom Action Bar
                HStack(spacing: 28) {
                    Button {
                        Task { await saveToiPhone() }
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: "square.and.arrow.down")
                            Text("Save").font(.caption2)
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
                .padding(.horizontal, 28)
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
            let path = transcodeVideo ? "\(item.fileUrl ?? "")\(vaultToken != nil ? "&" : "?")transcode=1" : (item.fileUrl ?? "")
            AuthenticatedVideoView(pathOrURL: path, vaultToken: vaultToken)
        } else if playingLive, item.id == currentItem.id, let livePath = item.liveVideoUrl {
            AuthenticatedVideoView(pathOrURL: livePath, vaultToken: vaultToken)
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

    private func saveToiPhone() async {
        guard let filePath = currentItem.fileUrl else { return }
        if currentItem.mediaType == "video" {
            guard let url = await APIClient.shared.authenticatedURL(for: filePath, vaultToken: vaultToken) else {
                saveToast = "Invalid video URL"
                return
            }
            saveToast = "Downloading video..."
            do {
                let (downloadedURL, response) = try await URLSession.shared.download(from: url)
                guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                    saveToast = "Download failed"
                    return
                }
                let ext = (currentItem.filename as NSString).pathExtension
                let safeExt = ext.isEmpty ? "mp4" : ext
                let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(safeExt)")
                try? FileManager.default.removeItem(at: tempURL)
                try FileManager.default.moveItem(at: downloadedURL, to: tempURL)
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
}

// MARK: - Authenticated AVPlayer Wrapper
struct AuthenticatedVideoView: View {
    let pathOrURL: String
    var vaultToken: String? = nil

    @State private var player: AVPlayer? = nil

    var body: some View {
        Group {
            if let player = player {
                VideoPlayer(player: player)
                    .onDisappear {
                        player.pause()
                    }
            } else {
                ProgressView()
                    .tint(.white)
            }
        }
        .task(id: pathOrURL) {
            guard let url = await APIClient.shared.authenticatedURL(for: pathOrURL, vaultToken: vaultToken) else { return }
            let headers = await APIClient.shared.authHeaders(vaultToken: vaultToken, contentType: nil)
            let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
            let item = AVPlayerItem(asset: asset)
            let avPlayer = AVPlayer(playerItem: item)
            self.player = avPlayer
            avPlayer.play()
        }
    }
}