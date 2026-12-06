
import SwiftUI
import PhotosUI
import AVKit
import AVFoundation
import Photos
import UIKit
import MapKit

private struct DateMediaSection: Identifiable {
    let id: String
    let title: String
    let shortLabel: String
    let items: [MediaItem]
}

private struct StackSelection: Identifiable {
    let id = UUID()
    let items: [MediaItem]
}

struct LibraryView: View {
    let pcOnline: Bool
    @Binding var externalSearchQuery: String
    @Binding var externalLibraryView: String

    @AppStorage("lv_active_profile_id") private var activeProfileId: Int = 1
    @ObservedObject var config = AppConfig.shared
    @State private var libraryView = "library" // "library" | "favorites" | "recent" | "albums" | "memories" | "trips" | "archive" | "trash"
    @State private var items: [MediaItem] = []
    @State private var total = 0
    @State private var sources: [SourceFolder] = []
    @State private var memories: [MediaItem] = []
    @State private var memoriesDateLabel = ""
    @State private var albums: [VirtualAlbum] = []
    @State private var activeAlbum: VirtualAlbum? = nil
    @State private var trips: [TripMemory] = []
    @State private var activeTripTitle: String? = nil
    @State private var activeTripIds: [Int]? = nil

    @State private var selectedSource = "All"
    @State private var mediaType = "all"
    @State private var searchText = ""
    @State private var searchOpen = false
    @State private var semanticMode = true
    @State private var gridColumns = 3

    @State private var isLoading = false
    @State private var isLoadingMore = false
    @State private var hasMore = true

    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showDeleteConfirm = false

    @State private var pickedItems: [PhotosPickerItem] = []
    @State private var showPhotosPicker = false
    @State private var isUploadingPicked = false
    @State private var toastMessage: String? = nil

    @State private var lightboxItem: MediaItem? = nil
    @State private var memoriesLightboxItem: MediaItem? = nil
    @State private var memoriesLightboxItems: [MediaItem] = []
    @State private var showPlacesMap = false
    @State private var showDuplicatesCleaner = false
    @State private var showReviewClean = false
    @State private var showCreateAlbum = false
    @State private var showAddToAlbum = false
    @State private var showBulkMetadata = false
    @State private var showShareSheet = false
    @State private var showYearInReview = false
    @State private var activeStack: StackSelection? = nil
    @State private var startSlideshowOnOpen = false

    @State private var scrubbingSectionTitle: String? = nil
    @FocusState private var searchFocused: Bool

    // Map stackId -> all items in that stack
    private var stackMap: [String: [MediaItem]] {
        var map: [String: [MediaItem]] = [:]
        for it in items {
            if let sid = it.stackId, !sid.isEmpty {
                map[sid, default: []].append(it)
            }
        }
        return map
    }

    // Collapsed list for the grid (shows stack head only when viewing main library without text search)
    private var displayItems: [MediaItem] {
        guard libraryView == "library" && searchText.trimmingCharacters(in: .whitespaces).isEmpty else {
            return items
        }
        var seenStacks = Set<String>()
        var list: [MediaItem] = []
        for it in items {
            if let sid = it.stackId, !sid.isEmpty {
                if !seenStacks.contains(sid) {
                    seenStacks.insert(sid)
                    list.append(it)
                }
            } else {
                list.append(it)
            }
        }
        return list
    }

    private var useTimelineGrouping: Bool {
        (libraryView == "library" || libraryView == "favorites")
            && config.showTimelineGrouping
            && (config.librarySort == .newest || config.librarySort == .oldest)
            && !(semanticMode && !searchText.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private var groupedSections: [DateMediaSection] {
        Self.buildDateSections(from: displayItems)
    }

    @ViewBuilder
    private var toastOverlay: some View {
        if let msg = toastMessage {
            Text(msg)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(.ultraThinMaterial)
                .background(Color.lvPrimary.opacity(0.85))
                .clipShape(Capsule())
                .padding(.bottom, 14)
        }
    }

    private var rootContent: some View {
        VStack(spacing: 0) {
            topHeaderBar

            if !pcOnline {
                OfflinePCView(subtitle: "Connect Tailscale and wake your Windows PC to browse your library.")
            } else {
                controlsHeader
                mainContentBody
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .bottom) { toastOverlay }
        .background(Color.lvBg.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { searchFocused = false }
                    .fontWeight(.semibold)
            }
        }
    }

    var body: some View {
        NavigationStack {
            withLifecycleHooks(
                withLibrarySheets(
                    withPickersAndCovers(rootContent)
                )
            )
        }
    }

    @ViewBuilder
    private func withPickersAndCovers<Content: View>(_ content: Content) -> some View {
        content
            .photosPicker(isPresented: $showPhotosPicker, selection: $pickedItems, maxSelectionCount: 25, matching: .any(of: [.images, .videos]))
            .onChange(of: pickedItems) { _, newItems in
                guard !newItems.isEmpty else { return }
                Task { await uploadPickedPhotos(newItems) }
            }
            .confirmationDialog("Permanently Delete \(selectedIds.count) item(s)?", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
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
                    items: displayItems,
                    initialItem: item,
                    startSlideshow: startSlideshowOnOpen,
                    onDeleted: { handleLightboxDeleted($0) }
                )
            }
            .fullScreenCover(item: $memoriesLightboxItem) { item in
                let scope = memoriesLightboxItems.isEmpty ? memories : memoriesLightboxItems
                MediaLightboxView(
                    items: scope,
                    initialItem: item,
                    onDeleted: { handleLightboxDeleted($0, fromMemories: true) }
                )
            }
    }

    @ViewBuilder
    private func withLibrarySheets<Content: View>(_ content: Content) -> some View {
        content
            .sheet(isPresented: $showPlacesMap) { PlacesMapSheet() }
            .sheet(isPresented: $showDuplicatesCleaner) {
                DuplicatesCleanerSheet { Task { await loadPage(reset: true) } }
            }
            .sheet(isPresented: $showReviewClean) {
                ReviewCleanSheet { Task { await loadPage(reset: true) } }
            }
            .sheet(isPresented: $showCreateAlbum) {
                CreateAlbumSheet {
                    Task { await loadAlbums() }
                }
            }
            .sheet(isPresented: $showAddToAlbum) {
                AddToAlbumSheet(albums: albums, mediaIds: Array(selectedIds)) { albumName in
                    showToast("Added to \(albumName)")
                    selectMode = false
                    selectedIds.removeAll()
                    Task { await loadAlbums() }
                }
            }
            .sheet(isPresented: $showBulkMetadata) {
                BulkMetadataSheet(mediaIds: Array(selectedIds)) {
                    showToast("Metadata updated!")
                    selectMode = false
                    selectedIds.removeAll()
                    Task { await loadPage(reset: true) }
                }
            }
            .sheet(item: $activeStack) { stack in
                PhotoStackSheet(items: stack.items) { target in
                    activeStack = nil
                    lightboxItem = target
                }
            }
            .sheet(isPresented: $showShareSheet) {
                ShareCreateSheet(
                    albumId: activeAlbum?.id,
                    mediaIds: selectedIds.isEmpty ? Array(items.prefix(24).map { $0.id }) : Array(selectedIds)
                )
            }
            .sheet(isPresented: $showYearInReview) {
                YearInReviewSheet()
            }
    }

    @ViewBuilder
    private func withLifecycleHooks<Content: View>(_ content: Content) -> some View {
        content
            .task {
                await applyExternalRouting()
                await loadSources()
                await loadMemories()
                await loadAlbums()
                await loadPage(reset: true)
            }
            .onChange(of: activeProfileId) { _, _ in
                Task { await loadPage(reset: true) }
            }
            .onChange(of: externalSearchQuery) { _, newVal in
                guard !newVal.isEmpty else { return }
                libraryView = "library"
                activeAlbum = nil
                searchText = newVal
                searchOpen = true
                semanticMode = true
                externalSearchQuery = ""
                Task { await loadPage(reset: true) }
            }
            .onChange(of: externalLibraryView) { _, newVal in
                guard !newVal.isEmpty else { return }
                Task {
                    await applyExternalRouting()
                    await loadPage(reset: true)
                }
            }
    }

    private func handleLightboxDeleted(_ deletedId: Int, fromMemories: Bool = false) {
        if fromMemories {
            memories.removeAll { $0.id == deletedId }
        } else {
            total = max(0, total - 1)
        }
        items.removeAll { $0.id == deletedId }
    }

    private func applyExternalRouting() async {
        if !externalSearchQuery.isEmpty {
            searchText = externalSearchQuery
            searchOpen = true
            semanticMode = true
            externalSearchQuery = ""
        }
        if !externalLibraryView.isEmpty {
            let target = externalLibraryView
            externalLibraryView = ""
            if target.hasPrefix("album:"), let aid = Int(target.dropFirst(6)) {
                await loadAlbums()
                if let match = albums.first(where: { $0.id == aid }) {
                    libraryView = "albums"
                    activeAlbum = match
                }
            } else {
                libraryView = target
                activeAlbum = nil
                activeTripIds = nil
                activeTripTitle = nil
                if target == "trips" {
                    await loadTrips()
                }
            }
        }
    }

    // MARK: - Top Header Bar
    private var topHeaderBar: some View {
        HStack(spacing: 12) {
            Text("Photos")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color.lvText)

            Spacer()

            if pcOnline {
                Button {
                    withAnimation(.spring(response: 0.28)) {
                        searchOpen.toggle()
                        if searchOpen {
                            searchFocused = true
                        } else {
                            searchFocused = false
                            if !searchText.isEmpty {
                                searchText = ""
                                Task { await loadPage(reset: true) }
                            }
                        }
                    }
                } label: {
                    Image(systemName: searchOpen ? "xmark" : "magnifyingglass")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(searchOpen ? Color.lvPrimary : Color.lvText)
                        .padding(6)
                }

                Button {
                    showPhotosPicker = true
                } label: {
                    if isUploadingPicked {
                        ProgressView().scaleEffect(0.75).padding(6)
                    } else {
                        Image(systemName: "arrow.up.circle")
                            .font(.system(size: 18, weight: .medium))
                            .foregroundStyle(Color.lvPrimary)
                            .padding(6)
                    }
                }

                Button {
                    searchFocused = false
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selectMode.toggle()
                    if !selectMode { selectedIds.removeAll() }
                } label: {
                    Text(selectMode ? "Done" : "Select")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selectMode ? Color.lvPrimary : Color.lvText)
                }

                Menu {
                    Button {
                        withAnimation(.spring(response: 0.25)) {
                            gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                        }
                    } label: {
                        Label("Grid Size (\(gridColumns)×)", systemImage: "square.grid.3x3")
                    }

                    Button { showPlacesMap = true } label: {
                        Label("Places Map", systemImage: "map")
                    }

                    Button { showReviewClean = true } label: {
                        Label("Review & Clean", systemImage: "sparkles")
                    }

                    Button { showDuplicatesCleaner = true } label: {
                        Label("Duplicates Cleaner", systemImage: "square.on.square.dashed")
                    }

                    Button {
                        Task {
                            try? await APIClient.shared.rebuildStacks()
                            showToast("Rebuilding burst & RAW stacks...")
                            await loadPage(reset: true)
                        }
                    } label: {
                        Label("Rebuild Photo Stacks", systemImage: "square.stack.3d.up")
                    }

                    Button {
                        libraryView = "trips"
                        activeAlbum = nil
                        activeTripIds = nil
                        activeTripTitle = nil
                        Task { await loadTrips() }
                    } label: {
                        Label("Trip Memories", systemImage: "safari")
                    }

                    Button { showYearInReview = true } label: {
                        Label("Year in Review", systemImage: "star.circle")
                    }

                    if !displayItems.isEmpty {
                        Button {
                            startSlideshowOnOpen = true
                            lightboxItem = displayItems.first
                        } label: {
                            Label("Slideshow", systemImage: "play.tv")
                        }
                    }

                    Divider()

                    Button {
                        libraryView = "archive"
                        activeAlbum = nil
                        Task { await loadPage(reset: true) }
                    } label: {
                        Label("Archive", systemImage: "archivebox")
                    }

                    Button {
                        libraryView = "trash"
                        activeAlbum = nil
                        Task { await loadPage(reset: true) }
                    } label: {
                        Label("30-Day Trash", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(Color.lvText)
                        .padding(6)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 8)
    }

    // MARK: - Controls Header
    private var controlsHeader: some View {
        VStack(spacing: 10) {
            if searchOpen {
                HStack(spacing: 8) {
                    HStack(spacing: 8) {
                        Image(systemName: semanticMode ? "sparkles" : "magnifyingglass")
                            .foregroundStyle(semanticMode ? Color.lvPrimary : Color.lvMuted)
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
                            .background(semanticMode ? Color.lvPrimary : Color.lvSurface)
                            .foregroundStyle(semanticMode ? .white : Color.lvText)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                }
                .padding(.horizontal, 16)
                .transition(.move(edge: .top).combined(with: .opacity))
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([
                        ("library", "All Photos", "photo.on.rectangle"),
                        ("favorites", "Favorites", "heart.fill"),
                        ("recent", "Recent", "clock"),
                        ("albums", "Albums", "folder.fill"),
                        ("memories", "Memories", "star.fill")
                    ], id: \.0) { val, title, icon in
                        let active = libraryView == val
                        Button {
                            searchFocused = false
                            libraryView = val
                            activeAlbum = nil
                            activeTripIds = nil
                            activeTripTitle = nil
                            selectMode = false
                            selectedIds.removeAll()
                            Task {
                                if val == "albums" { await loadAlbums() }
                                else if val == "memories" { await loadMemories() }
                                await loadPage(reset: true)
                            }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: icon)
                                    .font(.caption2)
                                Text(title)
                                    .font(.caption.weight(.semibold))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(active ? Color.lvPrimary : Color.lvCard)
                            .foregroundStyle(active ? .white : Color.lvMuted)
                            .overlay(Capsule().stroke(active ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                            .clipShape(Capsule())
                        }
                    }

                    if libraryView == "archive" || libraryView == "trash" || libraryView == "trips" {
                        Text(libraryView == "trash" ? "30-Day Trash" : libraryView.capitalized)
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(Color.lvAccent.opacity(0.2))
                            .foregroundStyle(Color.lvAccent)
                            .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, 16)
            }

            if libraryView != "albums" && libraryView != "memories" && !(libraryView == "trips" && activeTripIds == nil) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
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
                            HStack(spacing: 5) {
                                Image(systemName: "folder")
                                    .font(.caption2)
                                Text(selectedSource == "All" ? "All Folders" : selectedSource)
                                    .font(.caption.weight(.semibold))
                                    .lineLimit(1)
                                Image(systemName: "chevron.down")
                                    .font(.system(size: 9))
                            }
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(selectedSource == "All" ? Color.lvCard : Color.lvPrimary.opacity(0.16))
                            .foregroundStyle(selectedSource == "All" ? Color.lvText : Color.lvPrimary)
                            .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(Capsule())
                        }

                        ForEach([("all", "All"), ("photo", "Photos"), ("video", "Videos")], id: \.0) { val, title in
                            Button {
                                searchFocused = false
                                mediaType = val
                                Task { await loadPage(reset: true) }
                            } label: {
                                Text(title)
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 7)
                                    .background(mediaType == val ? Color.lvSurface : Color.lvCard)
                                    .foregroundStyle(mediaType == val ? Color.lvText : Color.lvMuted)
                                    .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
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
                            HStack(spacing: 4) {
                                Text(config.librarySort.shortLabel)
                                    .font(.caption.weight(.semibold))
                                Image(systemName: "arrow.up.arrow.down")
                                    .font(.caption2)
                            }
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(Color.lvCard)
                            .foregroundStyle(Color.lvText)
                            .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(Capsule())
                        }

                        Button {
                            showShareSheet = true
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "square.and.arrow.up")
                                Text("Share")
                            }
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(Color.lvCard)
                            .foregroundStyle(Color.lvText)
                            .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(Capsule())
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }

            if selectMode {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        Text("\(selectedIds.count) selected")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvPrimary)

                        Button(selectedIds.count == displayItems.count ? "Deselect All" : "Select All") {
                            if selectedIds.count == displayItems.count { selectedIds.removeAll() }
                            else { selectedIds = Set(displayItems.map { $0.id }) }
                        }
                        .font(.caption.weight(.semibold))

                        if libraryView == "trash" {
                            Button("Restore") {
                                Task { await restoreSelected() }
                            }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvEmerald)
                            .disabled(selectedIds.isEmpty)

                            Button("Delete Forever") {
                                showDeleteConfirm = true
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvRose)
                            .disabled(selectedIds.isEmpty)
                        } else {
                            Button("Add to Album") {
                                showAddToAlbum = true
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(selectedIds.isEmpty)

                            Button("Date / GPS") {
                                showBulkMetadata = true
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(selectedIds.isEmpty)

                            Button("Save") {
                                Task { await downloadSelectedToiPhone() }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(selectedIds.isEmpty)

                            Button(libraryView == "archive" ? "Unarchive" : "Archive") {
                                Task { await archiveSelected(archived: libraryView != "archive") }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(selectedIds.isEmpty)

                            Button("Vault") {
                                Task { await hideSelectedToVault() }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(selectedIds.isEmpty)

                            Button("Trash") {
                                Task { await trashSelected() }
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvRose)
                            .disabled(selectedIds.isEmpty)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                }
                .background(Color.lvPrimary.opacity(0.14))
            }
        }
        .padding(.bottom, 8)
    }

    // MARK: - Main Content Body
    @ViewBuilder
    private var mainContentBody: some View {
        if libraryView == "albums" && activeAlbum == nil {
            albumsOverview
        } else if libraryView == "memories" {
            memoriesOverview
        } else if libraryView == "trips" && activeTripIds == nil {
            tripsOverview
        } else {
            VStack(spacing: 0) {
                if let alb = activeAlbum {
                    HStack {
                        Button {
                            activeAlbum = nil
                            items = []
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left")
                                Text("Albums • \(alb.name)")
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvPrimary)
                        }
                        Spacer()
                        Button {
                            showShareSheet = true
                        } label: {
                            Label("Share Album", systemImage: "square.and.arrow.up")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.lvPrimary)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                } else if let tripTitle = activeTripTitle {
                    HStack {
                        Button {
                            activeTripIds = nil
                            activeTripTitle = nil
                            items = []
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left")
                                Text("Trips • \(tripTitle)")
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvPrimary)
                        }
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                } else if libraryView == "trash" && !items.isEmpty {
                    HStack {
                        Text("Items in Trash are permanently deleted after 30 days.")
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                        Spacer()
                        Button("Empty Trash") {
                            Task {
                                try? await APIClient.shared.emptyTrash()
                                items = []
                                showToast("Trash emptied")
                            }
                        }
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvRose)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                }

                mediaGrid
            }
        }
    }

    private var albumsOverview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("Virtual & Synced Albums")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(Color.lvText)
                    Spacer()
                    Button {
                        showCreateAlbum = true
                    } label: {
                        Label("New Album", systemImage: "plus")
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(LinearGradient.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                    }
                }

                if albums.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "folder.badge.plus")
                            .font(.system(size: 38))
                            .foregroundStyle(Color.lvPrimary)
                        Text("No albums yet")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Text("Sync your iPhone library to automatically preserve Apple Photos albums, or tap New Album.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(32)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 14) {
                        ForEach(albums) { alb in
                            VStack(alignment: .leading, spacing: 6) {
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .overlay {
                                        if let cov = alb.coverUrl, !cov.isEmpty {
                                            AuthAsyncImage(pathOrURL: cov)
                                        } else {
                                            Image(systemName: alb.isSmart ? "sparkles" : "folder.fill")
                                                .font(.title)
                                                .foregroundStyle(Color.lvPrimary)
                                        }
                                    }
                                    .clipped()
                                    .clipShape(RoundedRectangle(cornerRadius: 16))
                                    .overlay(alignment: .topLeading) {
                                        if alb.isSmart {
                                            Text("Smart")
                                                .font(.system(size: 10, weight: .bold))
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 3)
                                                .background(Color.lvAccent)
                                                .foregroundStyle(.white)
                                                .clipShape(Capsule())
                                                .padding(8)
                                        }
                                    }

                                Text(alb.name)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                Text("\(alb.itemCount) items")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                activeAlbum = alb
                                Task { await loadPage(reset: true) }
                            }
                            .contextMenu {
                                Button(role: .destructive) {
                                    Task {
                                        try? await APIClient.shared.deleteAlbum(id: alb.id)
                                        await loadAlbums()
                                    }
                                } label: {
                                    Label("Delete Album", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .padding(16)
        }
        .refreshable { await loadAlbums() }
    }

    private var memoriesByYear: [(year: String, items: [MediaItem])] {
        var dict: [String: [MediaItem]] = [:]
        for item in memories {
            let yr = (item.takenAt ?? "").count >= 4 ? String((item.takenAt ?? "").prefix(4)) : "Memories"
            dict[yr, default: []].append(item)
        }
        return dict.keys.sorted(by: >).map { (year: $0, items: dict[$0] ?? []) }
    }

    private var memoriesOverview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("On This Day")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Color.lvText)
                        Text(memoriesDateLabel.isEmpty ? "Today" : memoriesDateLabel)
                            .font(.caption2)
                            .foregroundStyle(Color.lvMuted)
                    }
                    Spacer()
                    Button {
                        showYearInReview = true
                    } label: {
                        Label("Year in Review", systemImage: "sparkles")
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(LinearGradient.lvMemories)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                    }
                }

                if memories.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "sparkles.rectangle.stack")
                            .font(.system(size: 38))
                            .foregroundStyle(Color.lvAccent)
                        Text("No \"On This Day\" memories yet")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(36)
                    .background(Color.lvCard)
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 10) {
                        ForEach(memoriesByYear, id: \.year) { group in
                            if let cover = group.items.first {
                                ZStack(alignment: .bottomLeading) {
                                    Rectangle()
                                        .fill(Color.lvSurface)
                                        .aspectRatio(4 / 3, contentMode: .fit)
                                        .overlay(AuthAsyncImage(pathOrURL: cover.thumbUrl))
                                        .clipped()

                                    LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: .center, endPoint: .bottom)

                                    HStack {
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(group.year)
                                                .font(.subheadline.weight(.bold))
                                                .foregroundStyle(.white)
                                            Text("\(group.items.count) item\(group.items.count == 1 ? "" : "s")")
                                                .font(.caption2.weight(.medium))
                                                .foregroundStyle(.white.opacity(0.85))
                                        }
                                        Spacer()
                                        Image(systemName: "photo.stack.fill")
                                            .font(.caption)
                                            .foregroundStyle(.white)
                                    }
                                    .padding(10)
                                }
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                                .onTapGesture {
                                    memoriesLightboxItems = group.items
                                    memoriesLightboxItem = cover
                                }
                            }
                        }
                    }
                }
            }
            .padding(16)
        }
        .refreshable { await loadMemories() }
    }

    private var tripsOverview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Automatic Trip Memories")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.lvText)

                if trips.isEmpty {
                    Text("No multi-day GPS trips detected yet.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                        .frame(maxWidth: .infinity)
                        .padding(36)
                        .background(Color.lvCard)
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                } else {
                    ForEach(trips) { tr in
                        HStack(spacing: 12) {
                            Rectangle()
                                .fill(Color.lvSurface)
                                .frame(width: 68, height: 68)
                                .overlay(AuthAsyncImage(pathOrURL: tr.coverUrl))
                                .clipShape(RoundedRectangle(cornerRadius: 12))

                            VStack(alignment: .leading, spacing: 3) {
                                Text(tr.title)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                Text("\(tr.startDate) → \(tr.endDate)")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                                Text("\(tr.count) photos")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(Color.lvPrimary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                                .foregroundStyle(Color.lvMuted)
                        }
                        .padding(12)
                        .background(Color.lvCard)
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                        .contentShape(Rectangle())
                        .onTapGesture {
                            activeTripTitle = tr.title
                            activeTripIds = tr.mediaIds
                            Task { await loadPage(reset: true) }
                        }
                    }
                }
            }
            .padding(16)
        }
    }

    private var memoriesCarousel: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles.rectangle.stack.fill")
                    .foregroundStyle(Color.lvAccent)
                Text("ON THIS DAY • \(memoriesDateLabel.uppercased())")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvAccent)
            }
            .padding(.horizontal, 16)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(memoriesByYear, id: \.year) { group in
                        if let cover = group.items.first {
                            ZStack(alignment: .bottomLeading) {
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .frame(width: 122, height: 144)
                                    .overlay(AuthAsyncImage(pathOrURL: cover.thumbUrl))
                                    .clipped()

                                LinearGradient(
                                    colors: [.clear, .black.opacity(0.75)],
                                    startPoint: .center,
                                    endPoint: .bottom
                                )

                                VStack(alignment: .leading, spacing: 1) {
                                    Text(group.year)
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(.white)
                                    Text("\(group.items.count) photo\(group.items.count == 1 ? "" : "s")")
                                        .font(.system(size: 9, weight: .medium))
                                        .foregroundStyle(.white.opacity(0.85))
                                }
                                .padding(8)
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .onTapGesture {
                                memoriesLightboxItems = group.items
                                memoriesLightboxItem = cover
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
            }
        }
        .padding(.bottom, 10)
    }

    private var mediaGrid: some View {
        ScrollViewReader { proxy in
            ZStack(alignment: .trailing) {
                ScrollView {
                    if libraryView == "library" && config.showMemories && !memories.isEmpty && searchText.isEmpty && selectedSource == "All" {
                        memoriesCarousel
                    }

                    let gridSpacing: CGFloat = gridColumns >= 4 ? 5 : 7
                    let cols = Array(repeating: GridItem(.flexible(), spacing: gridSpacing), count: gridColumns)

                    if isLoading && items.isEmpty {
                        LazyVGrid(columns: cols, spacing: gridSpacing) {
                            ForEach(0..<18, id: \.self) { _ in
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .opacity(0.75)
                            }
                        }
                        .padding(.horizontal, 14)
                    } else if displayItems.isEmpty {
                        VStack(spacing: 10) {
                            Image(systemName: "photo.on.rectangle.angled")
                                .font(.system(size: 36))
                                .foregroundStyle(Color.lvMuted)
                            Text("No photos or videos found")
                                .font(.subheadline)
                                .foregroundStyle(Color.lvMuted)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 80)
                    } else if useTimelineGrouping {
                        let sections = groupedSections
                        LazyVGrid(columns: cols, spacing: gridSpacing, pinnedViews: [.sectionHeaders]) {
                            ForEach(sections) { section in
                                Section {
                                    ForEach(section.items) { item in
                                        gridCell(item)
                                            .onAppear {
                                                if item.id == displayItems.last?.id, hasMore, !isLoadingMore {
                                                    Task { await loadPage(reset: false) }
                                                }
                                            }
                                    }
                                } header: {
                                    HStack {
                                        Text(section.title)
                                            .font(.subheadline.weight(.bold))
                                            .foregroundStyle(Color.lvText)
                                        Spacer()
                                        Text("\(section.items.count)")
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(Color.lvMuted)
                                    }
                                    .padding(.vertical, 8)
                                    .background(Color.lvBg.opacity(0.92))
                                    .id(section.id)
                                }
                            }
                        }
                        .padding(.horizontal, 14)

                        if isLoadingMore {
                            ProgressView()
                                .padding(.vertical, 20)
                        }
                    } else {
                        LazyVGrid(columns: cols, spacing: gridSpacing) {
                            ForEach(displayItems) { item in
                                gridCell(item)
                                    .onAppear {
                                        if item.id == displayItems.last?.id, hasMore, !isLoadingMore {
                                            Task { await loadPage(reset: false) }
                                        }
                                    }
                            }
                        }
                        .padding(.horizontal, 14)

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
                    await loadMemories()
                    await loadPage(reset: true)
                }

                if useTimelineGrouping && groupedSections.count >= 3 {
                    timelineScrubber(sections: groupedSections, proxy: proxy)
                }

                if let activeTitle = scrubbingSectionTitle {
                    Text(activeTitle)
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.lvPrimary)
                        .clipShape(Capsule())
                        .shadow(radius: 6)
                        .padding(.trailing, 34)
                        .allowsHitTesting(false)
                }
            }
        }
    }

    private func timelineScrubber(sections: [DateMediaSection], proxy: ScrollViewProxy) -> some View {
        GeometryReader { geo in
            VStack(spacing: 3) {
                ForEach(sections) { sec in
                    Circle()
                        .fill(scrubbingSectionTitle == sec.title ? Color.lvPrimary : Color.lvMuted.opacity(0.45))
                        .frame(width: 6, height: 6)
                }
            }
            .padding(.vertical, 10)
            .padding(.horizontal, 6)
            .background(.ultraThinMaterial)
            .clipShape(Capsule())
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
            .padding(.trailing, 4)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        let height = max(1, geo.size.height)
                        let fraction = min(1, max(0, value.location.y / height))
                        let idx = min(sections.count - 1, max(0, Int(fraction * CGFloat(sections.count))))
                        let target = sections[idx]
                        if scrubbingSectionTitle != target.title {
                            scrubbingSectionTitle = target.title
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            proxy.scrollTo(target.id, anchor: .top)
                        }
                    }
                    .onEnded { _ in
                        scrubbingSectionTitle = nil
                    }
            )
        }
        .frame(width: 28)
        .padding(.vertical, 36)
    }

    private func gridCell(_ item: MediaItem) -> some View {
        let checked = selectedIds.contains(item.id)
        let corner: CGFloat = gridColumns >= 4 ? 8 : 11
        let stackItems = (item.stackId != nil) ? stackMap[item.stackId!] : nil
        let stackCount = stackItems?.count ?? 0

        return Rectangle()
            .fill(Color.lvSurface)
            .aspectRatio(1, contentMode: .fit)
            .overlay(
                AuthAsyncImage(pathOrURL: item.thumbUrl)
            )
            .clipped()
            .clipShape(RoundedRectangle(cornerRadius: corner))
            .overlay(alignment: .topTrailing) {
                if item.mediaType == "video" {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.white)
                        .shadow(radius: 3)
                        .padding(6)
                } else if item.hasLiveVideo == true {
                    Image(systemName: "livephoto")
                        .font(.system(size: 12))
                        .foregroundStyle(.yellow)
                        .shadow(radius: 3)
                        .padding(6)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if item.isFavorite == true && !selectMode {
                    Image(systemName: "heart.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(Color.lvRose)
                        .shadow(radius: 2)
                        .padding(6)
                } else if (item.is360 == true || item.isPanorama == true) && !selectMode {
                    Text(item.is360 == true ? "360°" : "PANO")
                        .font(.system(size: 8, weight: .bold))
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(.black.opacity(0.7))
                        .foregroundStyle(Color.lvCyan)
                        .clipShape(Capsule())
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
                        .padding(5)
                } else if let stackItems, stackCount > 1 && !selectMode {
                    Button {
                        activeStack = StackSelection(items: stackItems)
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "square.stack.3d.up")
                            Text("\(stackCount)")
                        }
                        .font(.system(size: 9, weight: .bold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(.black.opacity(0.75))
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                        .padding(5)
                    }
                    .buttonStyle(.plain)
                }
            }
            .overlay(alignment: .topLeading) {
                if selectMode {
                    Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20))
                        .foregroundStyle(checked ? Color.lvPrimary : .white.opacity(0.85))
                        .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.35)))
                        .padding(6)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: corner)
                    .stroke(checked ? Color.lvPrimary : Color.clear, lineWidth: 3)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                searchFocused = false
                if selectMode {
                    if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                } else {
                    startSlideshowOnOpen = false
                    lightboxItem = item
                }
            }
    }

    // MARK: - Data Loading & Actions
    private func showToast(_ msg: String) {
        toastMessage = msg
        Task {
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            if toastMessage == msg { toastMessage = nil }
        }
    }

    private func loadSources() async {
        if let res = try? await APIClient.shared.listSources() {
            sources = res.sources
        }
    }

    private func loadMemories() async {
        if let res = try? await APIClient.shared.listMemories(limit: 100) {
            memories = res.items
            memoriesDateLabel = res.dateLabel ?? "Today"
        }
    }

    private func loadAlbums() async {
        if let res = try? await APIClient.shared.listAlbums() {
            albums = res.albums
        }
    }

    private func loadTrips() async {
        if let res = try? await APIClient.shared.listTrips() {
            trips = res.trips
        }
    }

    private func loadPage(reset: Bool) async {
        if libraryView == "albums" && activeAlbum == nil { return }
        if libraryView == "memories" { return }
        if libraryView == "trips" && activeTripIds == nil { return }

        if reset {
            isLoading = true
            hasMore = true
        } else {
            isLoadingMore = true
        }

        if let alb = activeAlbum {
            if let res = try? await APIClient.shared.getAlbumMedia(id: alb.id) {
                items = res.items
                total = res.items.count
                hasMore = false
            }
            isLoading = false
            isLoadingMore = false
            return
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
                view: libraryView == "trips" ? "library" : libraryView,
                mediaIds: activeTripIds,
                profileId: activeProfileId,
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
            hasMore = !isSemantic && activeTripIds == nil && items.count < res.total && !res.items.isEmpty
        } catch {
            // ignore transient errors
        }

        isLoading = false
        isLoadingMore = false
    }

    private func uploadPickedPhotos(_ pickerItems: [PhotosPickerItem]) async {
        isUploadingPicked = true
        defer {
            isUploadingPicked = false
            pickedItems = []
        }

        var uploaded = 0
        for (idx, pItem) in pickerItems.enumerated() {
            if let data = try? await pItem.loadTransferable(type: Data.self), !data.isEmpty {
                let isMovie = pItem.supportedContentTypes.contains(where: { $0.conforms(to: .movie) })
                let ext = isMovie ? "mov" : "jpg"
                let fname = "IMG_\(Int(Date().timeIntervalSince1970))_\(idx).\(ext)"
                let tmpURL = FileManager.default.temporaryDirectory.appendingPathComponent(fname)
                defer { try? FileManager.default.removeItem(at: tmpURL) }
                if (try? data.write(to: tmpURL)) != nil {
                    let uid = "pick_\(UUID().uuidString.prefix(12))"
                    if (try? await BackgroundUploader.shared.uploadFileResumable(
                        fileURL: tmpURL,
                        uploadId: uid,
                        filename: fname,
                        takenAt: ISO8601DateFormatter().string(from: Date()),
                        albums: activeAlbum != nil ? [activeAlbum!.name] : []
                    ) { _, _, _ in }) != nil {
                        uploaded += 1
                    }
                }
            }
        }
        if uploaded > 0 {
            showToast("Uploaded \(uploaded) item(s) to PC!")
            await loadPage(reset: true)
        }
    }

    private func downloadSelectedToiPhone() async {
        let targets = items.filter { selectedIds.contains($0.id) }
        guard !targets.isEmpty else { return }
        showToast("Saving \(targets.count) item(s)...")
        var saved = 0
        for item in targets {
            guard let filePath = item.fileUrl else { continue }
            if item.mediaType == "video" {
                let ext = (item.filename as NSString).pathExtension
                if let tmp = try? await APIClient.shared.downloadToTemp(pathOrURL: filePath, fileExtension: ext.isEmpty ? "mp4" : ext) {
                    defer { try? FileManager.default.removeItem(at: tmp) }
                    try? await PHPhotoLibrary.shared().performChanges {
                        PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: tmp)
                    }
                    saved += 1
                }
            } else {
                let sep = filePath.contains("?") ? "&" : "?"
                if let img = await APIClient.shared.loadImage(pathOrURL: "\(filePath)\(sep)web=1") {
                    UIImageWriteToSavedPhotosAlbum(img, nil, nil, nil)
                    saved += 1
                }
            }
        }
        selectMode = false
        selectedIds.removeAll()
        showToast("Saved \(saved) item(s) to iPhone Photos!")
    }

    private func archiveSelected(archived: Bool) async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        try? await APIClient.shared.archiveMedia(ids: ids, archived: archived)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
        showToast(archived ? "Archived" : "Unarchived")
    }

    private func trashSelected() async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        try? await APIClient.shared.trashMedia(ids: ids)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
        showToast("Moved to 30-Day Trash")
    }

    private func restoreSelected() async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        try? await APIClient.shared.restoreMedia(ids: ids)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
        showToast("Restored to Library")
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
        showToast("Moved to Private Vault")
    }

    // MARK: - Date Timeline Grouping
    private static let monthYearFormatter: DateFormatter = {
        let df = DateFormatter()
        df.dateFormat = "MMMM yyyy"
        return df
    }()

    private static let shortMonthFormatter: DateFormatter = {
        let df = DateFormatter()
        df.dateFormat = "MMM yy"
        return df
    }()

    private static let isoParsers: [DateFormatter] = {
        let formats = [
            "yyyy-MM-dd'T'HH:mm:ss.SSSSSS",
            "yyyy-MM-dd'T'HH:mm:ss",
            "yyyy-MM-dd HH:mm:ss",
            "yyyy-MM-dd"
        ]
        return formats.map { fmt in
            let df = DateFormatter()
            df.locale = Locale(identifier: "en_US_POSIX")
            df.dateFormat = fmt
            return df
        }
    }()

    private static func parseDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        let trimmed = raw.replacingOccurrences(of: "Z", with: "")
        for df in isoParsers {
            if let d = df.date(from: String(trimmed.prefix(26))) {
                return d
            }
        }
        return ISO8601DateFormatter().date(from: raw)
    }

    private static func buildDateSections(from items: [MediaItem]) -> [DateMediaSection] {
        let cal = Calendar.current
        var sections: [DateMediaSection] = []
        var sectionIndexByKey: [String: Int] = [:]

        for item in items {
            let key: String
            let title: String
            let shortLabel: String

            if let date = parseDate(item.takenAt) {
                if cal.isDateInToday(date) {
                    key = "today"
                    title = "Today"
                    shortLabel = "Today"
                } else if cal.isDateInYesterday(date) {
                    key = "yesterday"
                    title = "Yesterday"
                    shortLabel = "Yest"
                } else {
                    let comps = cal.dateComponents([.year, .month], from: date)
                    key = "\(comps.year ?? 0)-\(comps.month ?? 0)"
                    title = monthYearFormatter.string(from: date)
                    shortLabel = shortMonthFormatter.string(from: date)
                }
            } else {
                key = "undated"
                title = "Undated"
                shortLabel = "—"
            }

            if let idx = sectionIndexByKey[key] {
                let existing = sections[idx]
                sections[idx] = DateMediaSection(
                    id: existing.id,
                    title: existing.title,
                    shortLabel: existing.shortLabel,
                    items: existing.items + [item]
                )
            } else {
                sectionIndexByKey[key] = sections.count
                sections.append(DateMediaSection(id: key, title: title, shortLabel: shortLabel, items: [item]))
            }
        }
        return sections
    }
}

// MARK: - Helper Sheets
private struct PhotoStackSheet: View {
    @Environment(\.dismiss) private var dismiss
    let items: [MediaItem]
    let onSelect: (MediaItem) -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                    ForEach(items) { item in
                        Rectangle()
                            .fill(Color.lvSurface)
                            .aspectRatio(1, contentMode: .fit)
                            .overlay(AuthAsyncImage(pathOrURL: item.thumbUrl))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .contentShape(Rectangle())
                            .onTapGesture {
                                dismiss()
                                onSelect(item)
                            }
                    }
                }
                .padding(16)
            }
            .navigationTitle("Photo Stack (\(items.count))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
        }
    }
}

private struct BulkMetadataSheet: View {
    @Environment(\.dismiss) private var dismiss
    let mediaIds: [Int]
    let onUpdated: () -> Void

    @State private var takenAt = ""
    @State private var locationName = ""
    @State private var latitude = ""
    @State private var longitude = ""
    @State private var isSaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Update Date & Location (\(mediaIds.count) items)") {
                    TextField("Date (e.g. 2026-07-15T14:30:00)", text: $takenAt)
                    TextField("Location Name (e.g. Marrakech)", text: $locationName)
                    TextField("Latitude (optional)", text: $latitude)
                        .keyboardType(.decimalPad)
                    TextField("Longitude (optional)", text: $longitude)
                        .keyboardType(.decimalPad)
                }
            }
            .navigationTitle("Edit Date & GPS")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Apply") {
                        Task {
                            isSaving = true
                            try? await APIClient.shared.bulkMetadata(
                                ids: mediaIds,
                                takenAt: takenAt.isEmpty ? nil : takenAt,
                                latitude: Double(latitude),
                                longitude: Double(longitude),
                                locationName: locationName.isEmpty ? nil : locationName
                            )
                            isSaving = false
                            onUpdated()
                            dismiss()
                        }
                    }
                    .fontWeight(.bold)
                    .disabled(isSaving)
                }
            }
        }
    }
}

private struct CreateAlbumSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onCreated: () -> Void

    @State private var name = ""
    @State private var isSmart = false
    @State private var year = ""
    @State private var query = ""
    @State private var mediaType = ""
    @State private var isSaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Album Details") {
                    TextField("Album Name (e.g. Summer 2026)", text: $name)
                    Toggle("Smart Album (Auto-Updates)", isOn: $isSmart)
                }
                if isSmart {
                    Section("Smart Rules") {
                        Picker("Type", selection: $mediaType) {
                            Text("All").tag("")
                            Text("Photos Only").tag("photo")
                            Text("Videos Only").tag("video")
                        }
                        TextField("Year (e.g. 2026)", text: $year)
                            .keyboardType(.numberPad)
                        TextField("Keyword / Location", text: $query)
                    }
                }
            }
            .navigationTitle("New Album")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Create") {
                        Task {
                            isSaving = true
                            var rules: [String: String] = [:]
                            if !mediaType.isEmpty { rules["media_type"] = mediaType }
                            if !year.isEmpty { rules["year"] = year }
                            if !query.isEmpty { rules["query"] = query }
                            _ = try? await APIClient.shared.createAlbum(name: name, isSmart: isSmart, rules: rules)
                            onCreated()
                            dismiss()
                        }
                    }
                    .fontWeight(.bold)
                    .disabled(isSaving || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}

private struct AddToAlbumSheet: View {
    @Environment(\.dismiss) private var dismiss
    let albums: [VirtualAlbum]
    let mediaIds: [Int]
    let onAdded: (String) -> Void

    var body: some View {
        NavigationStack {
            List {
                let manualAlbums = albums.filter { !$0.isSmart }
                if manualAlbums.isEmpty {
                    Text("No manual albums yet. Create one in the Albums tab first.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                } else {
                    ForEach(manualAlbums) { alb in
                        Button {
                            Task {
                                try? await APIClient.shared.addAlbumItems(albumId: alb.id, mediaIds: mediaIds)
                                onAdded(alb.name)
                                dismiss()
                            }
                        } label: {
                            HStack {
                                Image(systemName: "folder.fill").foregroundStyle(Color.lvPrimary)
                                Text(alb.name).foregroundStyle(Color.lvText)
                                Spacer()
                                Text("\(alb.itemCount)").font(.caption2).foregroundStyle(Color.lvMuted)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Add to Album")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}

private struct ShareCreateSheet: View {
    @Environment(\.dismiss) private var dismiss
    let albumId: Int?
    let mediaIds: [Int]

    @State private var title = "Shared Photos"
    @State private var password = ""
    @State private var expiresHours = 72
    @State private var isPhotoRequest = false
    @State private var generatedUrl: String? = nil
    @State private var isCreating = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Share Link Options") {
                    TextField("Title", text: $title)
                    SecureField("Optional Password", text: $password)
                    Stepper("Expires in \(expiresHours) hours", value: $expiresHours, in: 1...720, step: 12)
                    Toggle("Guest Photo Request (Accepts Uploads)", isOn: $isPhotoRequest)
                }

                if let url = generatedUrl {
                    Section("Link Ready (Copied!)") {
                        Text(url)
                            .font(.caption.monospaced())
                            .foregroundStyle(Color.lvEmerald)
                            .textSelection(.enabled)
                    }
                }

                Section {
                    Button {
                        Task {
                            isCreating = true
                            if let res = try? await APIClient.shared.createShare(
                                title: title,
                                albumId: albumId,
                                mediaIds: albumId == nil ? mediaIds : nil,
                                password: password.isEmpty ? nil : password,
                                expiresHours: expiresHours,
                                isPhotoRequest: isPhotoRequest
                            ), let base = try? APIClient.shared.baseURL() {
                                let full = "\(base)/share/\(res.token)"
                                generatedUrl = full
                                UIPasteboard.general.string = full
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                            }
                            isCreating = false
                        }
                    } label: {
                        HStack {
                            Spacer()
                            if isCreating { ProgressView() }
                            else { Text("Generate & Copy Link").fontWeight(.bold) }
                            Spacer()
                        }
                    }
                    .disabled(isCreating)
                }
            }
            .navigationTitle("Share Media")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
        }
    }
}

private struct YearInReviewSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var data: YearInReviewResponse? = nil

    var body: some View {
        NavigationStack {
            ScrollView {
                if let d = data {
                    VStack(spacing: 16) {
                        HStack(spacing: 10) {
                            statBox(value: "\(d.photosCount)", label: "Photos", color: Color.lvPrimary)
                            statBox(value: "\(d.videosCount)", label: "Videos", color: Color.lvCyan)
                            statBox(value: "\(d.places.count)", label: "Places", color: Color.lvEmerald)
                        }

                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                            ForEach(d.highlights) { h in
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .overlay(AuthAsyncImage(pathOrURL: h.thumbUrl))
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                        }
                    }
                    .padding(16)
                } else {
                    ProgressView("Generating recap...")
                        .padding(.top, 80)
                        .frame(maxWidth: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle(data != nil ? "\(data!.year) Year in Review" : "Year in Review")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .task {
                data = try? await APIClient.shared.yearInReview()
            }
        }
    }

    private func statBox(value: String, label: String, color: Color) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(.title2.weight(.bold))
                .foregroundStyle(color)
            Text(label)
                .font(.caption2)
                .foregroundStyle(Color.lvMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
        .background(Color.lvCard)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }
}

// MARK: - Places Interactive Map Sheet
struct PlacesMapSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var placeItems: [MediaItem] = []
    @State private var isLoading = true
    @State private var cameraPosition: MapCameraPosition = .automatic
    @State private var selectedItem: MediaItem? = nil

    var body: some View {
        NavigationStack {
            ZStack {
                if isLoading {
                    ProgressView("Loading GPS locations...")
                } else if placeItems.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "map")
                            .font(.system(size: 42))
                            .foregroundStyle(Color.lvMuted)
                        Text("No GPS-tagged photos found")
                            .font(.headline)
                            .foregroundStyle(Color.lvText)
                        Text("Photos with location EXIF data will appear on this map.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                    }
                    .padding()
                } else {
                    Map(position: $cameraPosition) {
                        ForEach(placeItems) { item in
                            if let lat = item.latitude, let lon = item.longitude {
                                Annotation(item.filename, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)) {
                                    Button {
                                        selectedItem = item
                                    } label: {
                                        AuthAsyncImage(pathOrURL: item.thumbUrl)
                                            .frame(width: 44, height: 44)
                                            .clipShape(RoundedRectangle(cornerRadius: 10))
                                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(.white, lineWidth: 2))
                                            .shadow(radius: 4)
                                    }
                                }
                            }
                        }
                    }
                    .mapStyle(.standard(elevation: .realistic))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Places (\(placeItems.count))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .fullScreenCover(item: $selectedItem) { item in
                MediaLightboxView(items: placeItems, initialItem: item) { deletedId in
                    placeItems.removeAll { $0.id == deletedId }
                }
            }
            .task {
                isLoading = true
                if let res = try? await APIClient.shared.listPlaces(limit: 500) {
                    placeItems = res.items
                }
                isLoading = false
            }
        }
    }
}

// MARK: - iOS Review & Clean Sheet
struct ReviewCleanSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onChanged: () -> Void

    private let tabs: [(id: String, label: String, desc: String)] = [
        ("screenshots", "Screenshots", "Phone & PC screenshots (including iOS PNGs)"),
        ("low_res", "Low-Res", "Images under 480px or smaller than 45 KB"),
        ("blurry", "Blurry", "Out-of-focus or motion-blurred photos"),
        ("damaged", "Damaged", "Missing on disk, 0-byte files, or missing thumbnails"),
        ("bad_faces", "Bad Faces", "Tiny, distorted, or edge-clipped face detections"),
        ("similar", "Similar", "Visually similar bursts (pHash) — sharpest kept first")
    ]

    @State private var activeCategory = "screenshots"
    @State private var counts = CleanupCounts(screenshots: 0, lowRes: 0, blurry: 0, damaged: 0, badFaces: 0)
    @State private var items: [MediaItem] = []
    @State private var similarGroups: [SimilarGroup] = []
    @State private var selectedIds: Set<Int> = []
    @State private var isLoading = true
    @State private var isDeleting = false
    @State private var showConfirmDelete = false

    private func countFor(_ cat: String) -> Int? {
        switch cat {
        case "screenshots": return counts.screenshots
        case "low_res": return counts.lowRes
        case "blurry": return counts.blurry ?? 0
        case "damaged": return counts.damaged
        case "bad_faces": return counts.badFaces
        default: return nil
        }
    }

    private var activeDescription: String {
        tabs.first(where: { $0.id == activeCategory })?.desc ?? ""
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(tabs, id: \.id) { tab in
                            let active = activeCategory == tab.id
                            let cnt = countFor(tab.id)
                            Button {
                                activeCategory = tab.id
                                Task { await loadCategory() }
                            } label: {
                                Text(cnt != nil ? "\(tab.label) (\(cnt!))" : tab.label)
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 7)
                                    .background(active ? Color.lvPrimary : Color.lvCard)
                                    .foregroundStyle(active ? .white : Color.lvText)
                                    .overlay(Capsule().stroke(active ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }

                Text(activeDescription)
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)

                if (!items.isEmpty || !similarGroups.isEmpty) {
                    HStack {
                        if activeCategory != "similar" {
                            Button(selectedIds.count == items.count ? "Deselect All" : "Select All") {
                                if selectedIds.count == items.count { selectedIds.removeAll() }
                                else { selectedIds = Set(items.map { $0.id }) }
                            }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvPrimary)
                        }
                        Spacer()
                        Button("Delete (\(selectedIds.count))") {
                            showConfirmDelete = true
                        }
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvRose)
                        .disabled(selectedIds.isEmpty || isDeleting)
                    }
                    .padding(.horizontal, 16)
                }

                if isLoading {
                    Spacer()
                    ProgressView("Scanning category...")
                    Spacer()
                } else if activeCategory == "similar" {
                    if similarGroups.isEmpty {
                        Spacer()
                        VStack(spacing: 10) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 40))
                                .foregroundStyle(Color.lvEmerald)
                            Text("No visually similar bursts found")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Color.lvText)
                        }
                        Spacer()
                    } else {
                        ScrollView {
                            VStack(spacing: 14) {
                                ForEach(similarGroups) { grp in
                                    VStack(alignment: .leading, spacing: 8) {
                                        HStack {
                                            Text("\(grp.count) Similar Shots")
                                                .font(.caption.weight(.bold))
                                                .foregroundStyle(Color.lvText)
                                            Spacer()
                                            Button("Select \(grp.count - 1) Extra") {
                                                selectedIds.formUnion(grp.items.dropFirst().map { $0.id })
                                            }
                                            .font(.caption2.weight(.bold))
                                            .foregroundStyle(Color.lvRose)
                                        }
                                        ScrollView(.horizontal, showsIndicators: false) {
                                            HStack(spacing: 8) {
                                                ForEach(Array(grp.items.enumerated()), id: \.element.id) { idx, sItem in
                                                    let checked = selectedIds.contains(sItem.id)
                                                    ZStack(alignment: .bottomLeading) {
                                                        AuthAsyncImage(pathOrURL: sItem.thumbUrl)
                                                            .frame(width: 96, height: 96)
                                                            .clipShape(RoundedRectangle(cornerRadius: 10))
                                                            .overlay(
                                                                RoundedRectangle(cornerRadius: 10)
                                                                    .stroke(checked ? Color.lvRose : (idx == 0 ? Color.lvEmerald : Color.clear), lineWidth: 2.5)
                                                            )
                                                        Text(idx == 0 ? "Sharpest" : "Blur \(Int(sItem.blurScore))")
                                                            .font(.system(size: 9, weight: .bold))
                                                            .padding(.horizontal, 5)
                                                            .padding(.vertical, 2)
                                                            .background(.black.opacity(0.72))
                                                            .foregroundStyle(.white)
                                                            .clipShape(Capsule())
                                                            .padding(4)
                                                    }
                                                    .onTapGesture {
                                                        if checked { selectedIds.remove(sItem.id) } else { selectedIds.insert(sItem.id) }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    .padding(12)
                                    .background(Color.lvCard)
                                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 14))
                                }
                            }
                            .padding(.horizontal, 14)
                            .padding(.bottom, 20)
                        }
                    }
                } else if items.isEmpty {
                    Spacer()
                    VStack(spacing: 10) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 40))
                            .foregroundStyle(Color.lvEmerald)
                        Text("Nothing to clean in this category")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                    }
                    Spacer()
                } else {
                    ScrollView {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                            ForEach(items) { item in
                                let checked = selectedIds.contains(item.id)
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .overlay(AuthAsyncImage(pathOrURL: item.thumbUrl))
                                    .clipped()
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(alignment: .topLeading) {
                                        Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                                            .font(.system(size: 20))
                                            .foregroundStyle(checked ? Color.lvRose : .white.opacity(0.85))
                                            .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.35)))
                                            .padding(6)
                                    }
                                    .overlay(alignment: .bottomLeading) {
                                        if let sz = item.fileSize, sz > 0 {
                                            Text(ByteFormat.string(sz))
                                                .font(.system(size: 9, weight: .bold))
                                                .padding(.horizontal, 5)
                                                .padding(.vertical, 2)
                                                .background(.black.opacity(0.72))
                                                .foregroundStyle(.white)
                                                .clipShape(Capsule())
                                                .padding(4)
                                        }
                                    }
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(checked ? Color.lvRose : Color.clear, lineWidth: 3)
                                    )
                                    .contentShape(Rectangle())
                                    .onTapGesture {
                                        if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                                    }
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.bottom, 20)
                    }
                }
            }
            .padding(.top, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Review & Clean")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .confirmationDialog(
                "Delete \(selectedIds.count) item(s)?",
                isPresented: $showConfirmDelete,
                titleVisibility: .visible
            ) {
                Button("Delete Permanently from PC Disk", role: .destructive) {
                    Task { await deleteSelected(fromDisk: true) }
                }
                Button("Remove from App Only (Keep on PC)") {
                    Task { await deleteSelected(fromDisk: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                await loadCategory()
            }
        }
    }

    private func loadCategory() async {
        isLoading = true
        selectedIds.removeAll()
        if activeCategory == "similar" {
            if let res = try? await APIClient.shared.listSimilar() {
                similarGroups = res.groups
            }
            items = []
        } else {
            similarGroups = []
            if let res = try? await APIClient.shared.cleanupCategories(category: activeCategory) {
                counts = res.counts
                items = res.items
            }
        }
        isLoading = false
    }

    private func deleteSelected(fromDisk: Bool) async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        isDeleting = true
        try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: fromDisk)
        isDeleting = false
        onChanged()
        await loadCategory()
    }
}

// MARK: - iOS Duplicates Cleaner Sheet
struct DuplicatesCleanerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onChanged: () -> Void

    @State private var groups: [DuplicateGroup] = []
    @State private var totalReclaimable: Int64 = 0
    @State private var isLoading = true
    @State private var isDeleting = false
    @State private var showConfirmAll = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                if isLoading {
                    Spacer()
                    ProgressView("Scanning for SHA-256 duplicates...")
                    Spacer()
                } else if groups.isEmpty {
                    Spacer()
                    VStack(spacing: 10) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 42))
                            .foregroundStyle(Color.lvEmerald)
                        Text("No exact duplicates found!")
                            .font(.headline)
                            .foregroundStyle(Color.lvText)
                    }
                    Spacer()
                } else {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(groups.count) Duplicate Group(s)")
                                .font(.subheadline.weight(.bold))
                                .foregroundStyle(Color.lvText)
                            Text("\(ByteFormat.string(totalReclaimable)) reclaimable on PC disk")
                                .font(.caption)
                                .foregroundStyle(Color.lvAmber)
                        }
                        Spacer()
                        Button("Clean All") {
                            showConfirmAll = true
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.lvRose)
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                        .disabled(isDeleting)
                    }
                    .padding(.horizontal, 16)

                    List {
                        ForEach(groups) { grp in
                            HStack(spacing: 12) {
                                AuthAsyncImage(pathOrURL: grp.items.first?.thumbUrl)
                                    .frame(width: 50, height: 50)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))

                                VStack(alignment: .leading, spacing: 3) {
                                    Text("\(grp.items.first?.filename ?? "File") (\(grp.count) copies)")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                        .lineLimit(1)
                                    Text("Save \(ByteFormat.string(grp.reclaimableBytes))")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvAmber)
                                }

                                Spacer()

                                Button("Keep 1") {
                                    Task { await deleteGroupCopies(grp) }
                                }
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.lvRose.opacity(0.16))
                                .foregroundStyle(Color.lvRose)
                                .clipShape(Capsule())
                                .disabled(isDeleting)
                            }
                            .listRowBackground(Color.lvCard)
                        }
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                }
            }
            .padding(.top, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Duplicates Cleaner")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.bold)
                }
            }
            .confirmationDialog(
                "Delete all duplicate copies from PC disk (keeps 1 original of each)?",
                isPresented: $showConfirmAll,
                titleVisibility: .visible
            ) {
                Button("Delete All Duplicates (\(ByteFormat.string(totalReclaimable)))", role: .destructive) {
                    Task { await deleteAllCopies() }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                await loadDuplicates()
            }
        }
    }

    private func loadDuplicates() async {
        isLoading = true
        if let res = try? await APIClient.shared.listDuplicates() {
            groups = res.groups
            totalReclaimable = res.totalReclaimableBytes
        }
        isLoading = false
    }

    private func deleteGroupCopies(_ group: DuplicateGroup) async {
        let ids = Array(group.items.dropFirst().map { $0.id })
        guard !ids.isEmpty else { return }
        isDeleting = true
        try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: true)
        isDeleting = false
        onChanged()
        await loadDuplicates()
    }

    private func deleteAllCopies() async {
        let ids = groups.flatMap { $0.items.dropFirst().map { $0.id } }
        guard !ids.isEmpty else { return }
        isDeleting = true
        try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: true)
        isDeleting = false
        onChanged()
        await loadDuplicates()
    }
}

// MARK: - Native Full-Screen Lightbox
struct MediaLightboxView: View {
    let items: [MediaItem]
    let initialItem: MediaItem
    var vaultToken: String? = nil
    var startSlideshow: Bool = false
    let onDeleted: (Int) -> Void
    var onVaultReviewed: ((Int, String) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @State private var currentId: Int
    @State private var playingLive = false
    @State private var useHLS = false
    @State private var panoMode = false
    @State private var panoOffset: Double = 0.5
    @State private var slideshowOn = false
    @State private var showEditor = false
    @State private var showDeleteAlert = false
    @State private var saveToast: String? = nil
    @State private var favoriteOverride: [Int: Bool] = [:]
    @State private var editedUrlOverride: [Int: String] = [:]

    init(
        items: [MediaItem],
        initialItem: MediaItem,
        vaultToken: String? = nil,
        startSlideshow: Bool = false,
        onDeleted: @escaping (Int) -> Void,
        onVaultReviewed: ((Int, String) -> Void)? = nil
    ) {
        self.items = items
        self.initialItem = initialItem
        self.vaultToken = vaultToken
        self.startSlideshow = startSlideshow
        self.onDeleted = onDeleted
        self.onVaultReviewed = onVaultReviewed
        _currentId = State(initialValue: initialItem.id)
        _slideshowOn = State(initialValue: startSlideshow)
    }

    private var currentItem: MediaItem {
        items.first(where: { $0.id == currentId }) ?? initialItem
    }

    private var isCurrentFavorite: Bool {
        favoriteOverride[currentItem.id] ?? (currentItem.isFavorite == true)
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
                panoMode = false
                panoOffset = 0.5
                useHLS = Self.needsHLSByExtension(currentItem.filename)
            }
            .onAppear {
                useHLS = Self.needsHLSByExtension(currentItem.filename)
            }

            VStack {
                HStack(spacing: 8) {
                    Button {
                        slideshowOn = false
                        dismiss()
                    } label: {
                        Image(systemName: "arrow.left")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(11)
                            .background(.ultraThinMaterial)
                            .clipShape(Circle())
                    }

                    Spacer()

                    if vaultToken == nil {
                        Button {
                            Task {
                                let nextFav = !isCurrentFavorite
                                try? await APIClient.shared.favoriteMedia(ids: [currentItem.id], favorite: nextFav)
                                favoriteOverride[currentItem.id] = nextFav
                            }
                        } label: {
                            Image(systemName: isCurrentFavorite ? "heart.fill" : "heart")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(isCurrentFavorite ? Color.lvRose : .white)
                                .padding(10)
                                .background(.ultraThinMaterial)
                                .clipShape(Circle())
                        }

                        if currentItem.mediaType == "photo" && (currentItem.is360 == true || currentItem.isPanorama == true) {
                            Button {
                                panoMode.toggle()
                            } label: {
                                Text(currentItem.is360 == true ? "360°" : "PANO")
                                    .font(.caption2.weight(.bold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 7)
                                    .background(panoMode ? Color.lvCyan : Color.white.opacity(0.18))
                                    .foregroundStyle(panoMode ? .black : Color.lvCyan)
                                    .clipShape(Capsule())
                            }
                        }

                        if currentItem.mediaType == "photo" {
                            Button {
                                showEditor = true
                            } label: {
                                Image(systemName: "slider.horizontal.3")
                                    .font(.system(size: 15, weight: .bold))
                                    .foregroundStyle(.white)
                                    .padding(10)
                                    .background(.ultraThinMaterial)
                                    .clipShape(Circle())
                            }
                        }

                        Button {
                            slideshowOn.toggle()
                        } label: {
                            Image(systemName: slideshowOn ? "pause.fill" : "play.tv")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(slideshowOn ? Color.lvPrimary : .white)
                                .padding(10)
                                .background(.ultraThinMaterial)
                                .clipShape(Circle())
                        }
                    }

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
                                .background(useHLS ? Color.lvPrimary : Color.white.opacity(0.15))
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

                if !slideshowOn {
                    HStack(spacing: 24) {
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
                    .padding(.horizontal, 26)
                    .padding(.vertical, 12)
                    .background(.ultraThinMaterial)
                    .clipShape(Capsule())
                    .padding(.bottom, 16)
                }
            }
        }
        .task(id: slideshowOn) {
            while slideshowOn && !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                if !slideshowOn || Task.isCancelled { break }
                if let idx = items.firstIndex(where: { $0.id == currentId }), idx + 1 < items.count {
                    withAnimation { currentId = items[idx + 1].id }
                } else if let first = items.first {
                    withAnimation { currentId = first.id }
                }
            }
        }
        .sheet(isPresented: $showEditor) {
            PhotoEditorSheet(item: currentItem) { newUrl in
                editedUrlOverride[currentItem.id] = newUrl
                saveToast = "Edits saved!"
                Task {
                    try? await Task.sleep(nanoseconds: 1_800_000_000)
                    saveToast = nil
                }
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
        let isCurrent = item.id == currentId
        if item.mediaType == "video" {
            AuthenticatedVideoView(
                pathOrURL: item.fileUrl ?? "",
                hlsInitPath: vaultToken != nil ? "/api/vault/hls/\(item.id)" : "/api/media/\(item.id)/hls",
                useHLS: isCurrent && useHLS,
                isCurrent: isCurrent,
                vaultToken: vaultToken
            )
            .padding(.vertical, 64)
        } else if playingLive, isCurrent, let livePath = item.liveVideoUrl {
            AuthenticatedVideoView(
                pathOrURL: livePath,
                hlsInitPath: nil,
                useHLS: false,
                isCurrent: isCurrent,
                vaultToken: vaultToken
            )
            .padding(.vertical, 64)
        } else if panoMode, isCurrent {
            let baseFile = editedUrlOverride[item.id] ?? item.editedFileUrl ?? item.fileUrl ?? ""
            let sep = baseFile.contains("?") ? "&" : "?"
            PanoramicPanViewer(pathOrURL: "\(baseFile)\(sep)web=1", vaultToken: vaultToken, offset: $panoOffset)
        } else {
            let baseFile = editedUrlOverride[item.id] ?? item.editedFileUrl ?? item.fileUrl ?? ""
            let sep = baseFile.contains("?") ? "&" : "?"
            ZoomableAuthImage(
                pathOrURL: "\(baseFile)\(sep)web=1",
                vaultToken: vaultToken,
                onLongPress: item.hasLiveVideo == true ? {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    playingLive = true
                } : nil
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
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

// MARK: - Interactive Panoramic Pan Viewer
private struct PanoramicPanViewer: View {
    let pathOrURL: String
    var vaultToken: String? = nil
    @Binding var offset: Double

    @State private var image: UIImage? = nil

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: geo.size.width * 2.8, height: geo.size.height)
                        .offset(x: -CGFloat(offset) * (geo.size.width * 1.8))
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { val in
                                    let delta = val.translation.width / (geo.size.width * 1.8)
                                    offset = min(1.0, max(0.0, offset - Double(delta * 0.05)))
                                }
                        )
                } else {
                    ProgressView().tint(.white)
                }

                HStack(spacing: 12) {
                    Text("Pan 360°")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Color.lvCyan)
                    Slider(value: $offset, in: 0.0...1.0)
                        .tint(Color.lvCyan)
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 10)
                .background(.ultraThinMaterial)
                .clipShape(Capsule())
                .padding(.horizontal, 32)
                .padding(.bottom, 80)
            }
        }
        .task(id: pathOrURL) {
            image = await APIClient.shared.loadImage(pathOrURL: pathOrURL, vaultToken: vaultToken)
        }
    }
}

// MARK: - Non-Destructive Photo Editor Sheet
private struct PhotoEditorSheet: View {
    @Environment(\.dismiss) private var dismiss
    let item: MediaItem
    let onSaved: (String) -> Void

    @State private var edit = PhotoEditRequest()
    @State private var isSaving = false

    private let cropPresets: [(label: String, crop: [String: Double]?)] = [
        ("Full", nil),
        ("1:1 Square", ["x": 0.125, "y": 0.125, "w": 0.75, "h": 0.75]),
        ("16:9 Wide", ["x": 0.0, "y": 0.22, "w": 1.0, "h": 0.56]),
        ("Center 70%", ["x": 0.15, "y": 0.15, "w": 0.7, "h": 0.7])
    ]

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                let sep = (item.fileUrl ?? "").contains("?") ? "&" : "?"
                AuthAsyncImage(pathOrURL: "\(item.fileUrl ?? "")\(sep)web=1", contentMode: .fit)
                    .frame(maxHeight: 260)
                    .rotationEffect(.degrees(Double(edit.rotate)))
                    .scaleEffect(x: edit.flipH ? -1 : 1, y: 1)
                    .brightness(edit.brightness - 1.0)
                    .contrast(edit.contrast)
                    .saturation(edit.grayscale ? 0.0 : edit.saturation)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .padding(.horizontal, 16)

                Form {
                    Section("Crop Presets") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(cropPresets, id: \.label) { cp in
                                    let active = (edit.crop == nil && cp.crop == nil) || (edit.crop != nil && cp.crop != nil && edit.crop == cp.crop)
                                    Button {
                                        edit.crop = cp.crop
                                    } label: {
                                        Text(cp.label)
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 7)
                                            .background(active ? Color.lvPrimary : Color.lvCard)
                                            .foregroundStyle(active ? .white : Color.lvText)
                                            .clipShape(Capsule())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    Section("Transform") {
                        HStack {
                            Button("Rotate 90° (\(edit.rotate)°)") {
                                edit.rotate = (edit.rotate + 90) % 360
                            }
                            Spacer()
                            Button(edit.flipH ? "Flipped" : "Flip H") {
                                edit.flipH.toggle()
                            }
                        }
                    }

                    Section("Adjustments") {
                        VStack(alignment: .leading) {
                            Text("Brightness: \(String(format: "%.2f", edit.brightness))").font(.caption)
                            Slider(value: $edit.brightness, in: 0.5...1.6, step: 0.05)
                        }
                        VStack(alignment: .leading) {
                            Text("Contrast: \(String(format: "%.2f", edit.contrast))").font(.caption)
                            Slider(value: $edit.contrast, in: 0.5...1.6, step: 0.05)
                        }
                        VStack(alignment: .leading) {
                            Text("Saturation: \(String(format: "%.2f", edit.saturation))").font(.caption)
                            Slider(value: $edit.saturation, in: 0.0...1.8, step: 0.05)
                        }
                        Toggle("Black & White", isOn: $edit.grayscale)
                    }
                }
            }
            .navigationTitle("Photo Editor")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Reset") { edit = PhotoEditRequest() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") {
                        Task {
                            isSaving = true
                            if let res = try? await APIClient.shared.savePhotoEdit(mediaId: item.id, edit: edit),
                               let url = res.editedFileUrl {
                                onSaved("\(url)?t=\(Int(Date().timeIntervalSince1970))")
                                dismiss()
                            }
                            isSaving = false
                        }
                    }
                    .fontWeight(.bold)
                    .disabled(isSaving)
                }
            }
        }
    }
}

// MARK: - Pinch-to-Zoom & Double-Tap Image Viewer (UIScrollView)
struct ZoomableAuthImage: View {
    let pathOrURL: String
    var vaultToken: String? = nil
    var onLongPress: (() -> Void)? = nil

    @State private var image: UIImage? = nil
    @State private var failed = false

    init(pathOrURL: String, vaultToken: String? = nil, onLongPress: (() -> Void)? = nil) {
        self.pathOrURL = pathOrURL
        self.vaultToken = vaultToken
        self.onLongPress = onLongPress
        _image = State(initialValue: ImageMemoryCache.shared.get(forKey: pathOrURL, isPrivate: vaultToken != nil))
    }

    var body: some View {
        ZStack {
            if let image {
                ZoomableUIImageView(image: image, onLongPress: onLongPress)
            } else if failed {
                VStack(spacing: 8) {
                    Image(systemName: "photo")
                        .font(.largeTitle)
                        .foregroundStyle(Color.lvMuted)
                    Text("Could not load photo")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                }
            } else {
                ProgressView()
                    .tint(.white)
            }
        }
        .task(id: pathOrURL) {
            guard !pathOrURL.isEmpty else { return }
            failed = false
            if let loaded = await APIClient.shared.loadImage(pathOrURL: pathOrURL, vaultToken: vaultToken) {
                image = loaded
            } else if image == nil {
                failed = true
            }
        }
    }
}

private struct ZoomableUIImageView: UIViewRepresentable {
    let image: UIImage
    var onLongPress: (() -> Void)? = nil

    func makeCoordinator() -> Coordinator {
        Coordinator(onLongPress: onLongPress)
    }

    func makeUIView(context: Context) -> UIScrollView {
        let scrollView = UIScrollView()
        scrollView.delegate = context.coordinator
        scrollView.minimumZoomScale = 1.0
        scrollView.maximumZoomScale = 5.0
        scrollView.bouncesZoom = true
        scrollView.showsVerticalScrollIndicator = false
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.backgroundColor = .clear

        let imageView = UIImageView(image: image)
        imageView.contentMode = .scaleAspectFit
        imageView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(imageView)

        NSLayoutConstraint.activate([
            imageView.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor),
            imageView.heightAnchor.constraint(equalTo: scrollView.frameLayoutGuide.heightAnchor),
            imageView.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            imageView.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            imageView.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
            imageView.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
        ])

        context.coordinator.imageView = imageView
        context.coordinator.scrollView = scrollView

        let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleDoubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        scrollView.addGestureRecognizer(doubleTap)

        if onLongPress != nil {
            let longPress = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleLongPress(_:)))
            longPress.minimumPressDuration = 0.28
            scrollView.addGestureRecognizer(longPress)
        }

        return scrollView
    }

    func updateUIView(_ uiView: UIScrollView, context: Context) {
        if context.coordinator.imageView?.image !== image {
            context.coordinator.imageView?.image = image
            uiView.setZoomScale(1.0, animated: false)
        }
        context.coordinator.onLongPress = onLongPress
    }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        weak var imageView: UIImageView?
        weak var scrollView: UIScrollView?
        var onLongPress: (() -> Void)?

        init(onLongPress: (() -> Void)?) {
            self.onLongPress = onLongPress
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            imageView
        }

        @objc func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
            guard let scrollView else { return }
            if scrollView.zoomScale > 1.05 {
                scrollView.setZoomScale(1.0, animated: true)
            } else {
                let point = gesture.location(in: imageView)
                let size = scrollView.bounds.size
                let scale: CGFloat = 2.6
                let w = size.width / scale
                let h = size.height / scale
                let rect = CGRect(x: point.x - w / 2, y: point.y - h / 2, width: w, height: h)
                scrollView.zoom(to: rect, animated: true)
            }
        }

        @objc func handleLongPress(_ gesture: UILongPressGestureRecognizer) {
            if gesture.state == .began {
                onLongPress?()
            }
        }
    }
}

// MARK: - Native AVPlayerViewController Wrapper
struct NativeAVPlayerView: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.showsPlaybackControls = true
        vc.allowsPictureInPicturePlayback = true
        vc.canStartPictureInPictureAutomaticallyFromInline = true
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {
        if vc.player !== player {
            vc.player = player
        }
    }
}

// MARK: - Authenticated AVPlayer Wrapper (Direct Range + HLS Transcode)
struct AuthenticatedVideoView: View {
    let pathOrURL: String
    var hlsInitPath: String? = nil
    var useHLS: Bool = false
    var isCurrent: Bool = true
    var vaultToken: String? = nil

    @State private var player: AVPlayer? = nil
    @State private var activeHLSPlaylist: String? = nil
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
                NativeAVPlayerView(player: player)
            } else {
                ProgressView("Loading video...")
                    .tint(.white)
                    .foregroundStyle(.white)
            }
        }
        .task(id: "\(pathOrURL)|\(useHLS)|\(isCurrent)") {
            guard isCurrent else {
                await cleanup()
                return
            }
            await loadPlayer()
        }
        .onChange(of: isCurrent) { _, current in
            if !current {
                player?.pause()
            }
        }
        .onDisappear {
            Task { await cleanup() }
        }
    }

    private func loadPlayer() async {
        await cleanup()
        errorMsg = nil

        do {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            try? AVAudioSession.sharedInstance().setActive(true)

            let streamURL: URL?
            if useHLS, let hlsPath = hlsInitPath {
                let res: HLSStartResponse = try await APIClient.shared.request(
                    hlsPath,
                    method: "POST",
                    vaultToken: vaultToken,
                    timeout: 90
                )
                activeHLSPlaylist = res.playlistUrl
                streamURL = APIClient.shared.authenticatedURL(for: res.playlistUrl, vaultToken: vaultToken)
            } else {
                streamURL = APIClient.shared.authenticatedURL(for: pathOrURL, vaultToken: vaultToken)
            }

            guard !Task.isCancelled, isCurrent else {
                await stopActiveHLSIfNeeded()
                return
            }

            guard let url = streamURL else {
                errorMsg = "Invalid stream URL"
                return
            }
            let headers = APIClient.shared.authHeaders(vaultToken: vaultToken, contentType: nil)
            let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
            let item = AVPlayerItem(asset: asset)
            let avPlayer = AVPlayer(playerItem: item)
            avPlayer.allowsExternalPlayback = true
            self.player = avPlayer
            avPlayer.play()
        } catch {
            if !Task.isCancelled {
                errorMsg = error.localizedDescription
            }
        }
    }

    private func stopActiveHLSIfNeeded() async {
        if let playlist = activeHLSPlaylist {
            activeHLSPlaylist = nil
            await APIClient.shared.stopHLS(playlistUrl: playlist)
        }
    }

    private func cleanup() async {
        player?.pause()
        player = nil
        await stopActiveHLSIfNeeded()
    }
}