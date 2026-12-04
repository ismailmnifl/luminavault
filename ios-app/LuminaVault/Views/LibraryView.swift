import SwiftUI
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

struct LibraryView: View {
    let pcOnline: Bool
    @Binding var externalSearchQuery: String

    @ObservedObject var config = AppConfig.shared
    @State private var items: [MediaItem] = []
    @State private var total = 0
    @State private var sources: [SourceFolder] = []
    @State private var memories: [MediaItem] = []
    @State private var memoriesDateLabel = ""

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

    @State private var lightboxItem: MediaItem? = nil
    @State private var memoriesLightboxItem: MediaItem? = nil
    @State private var showPlacesMap = false
    @State private var showDuplicatesCleaner = false
    @State private var scrubbingSectionTitle: String? = nil
    @FocusState private var searchFocused: Bool

    private var useTimelineGrouping: Bool {
        config.showTimelineGrouping
            && (config.librarySort == .newest || config.librarySort == .oldest)
            && !(semanticMode && !searchText.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private var groupedSections: [DateMediaSection] {
        Self.buildDateSections(from: items)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                topHeaderBar

                if !pcOnline {
                    offlineBanner
                } else {
                    controlsHeader
                    mediaGrid
                }
            }
            .background(Color.lvBg.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .toolbar {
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
            .fullScreenCover(item: $memoriesLightboxItem) { item in
                MediaLightboxView(
                    items: memories,
                    initialItem: item,
                    onDeleted: { deletedId in
                        memories.removeAll { $0.id == deletedId }
                        items.removeAll { $0.id == deletedId }
                    }
                )
            }
            .sheet(isPresented: $showPlacesMap) {
                PlacesMapSheet()
            }
            .sheet(isPresented: $showDuplicatesCleaner) {
                DuplicatesCleanerSheet {
                    Task { await loadPage(reset: true) }
                }
            }
            .task {
                if !externalSearchQuery.isEmpty {
                    searchText = externalSearchQuery
                    searchOpen = true
                    semanticMode = true
                    externalSearchQuery = ""
                }
                await loadSources()
                await loadMemories()
                await loadPage(reset: true)
            }
            .onChange(of: externalSearchQuery) { _, newVal in
                guard !newVal.isEmpty else { return }
                searchText = newVal
                searchOpen = true
                semanticMode = true
                externalSearchQuery = ""
                Task { await loadPage(reset: true) }
            }
        }
    }

    private var topHeaderBar: some View {
        HStack(spacing: 14) {
            Text("PC Library")
                .font(.title2.weight(.bold))
                .foregroundStyle(Color.lvIndigo)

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
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(searchOpen ? Color.lvIndigo : Color.lvText)
                        .padding(6)
                }

                Button {
                    searchFocused = false
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selectMode.toggle()
                    if !selectMode { selectedIds.removeAll() }
                } label: {
                    Text(selectMode ? "Done" : "Select")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selectMode ? Color.lvIndigo : Color.lvText)
                }

                Menu {
                    Button {
                        withAnimation(.spring(response: 0.25)) {
                            gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                        }
                    } label: {
                        Label("Grid Size (\(gridColumns)×)", systemImage: "square.grid.3x3")
                    }

                    Button {
                        showPlacesMap = true
                    } label: {
                        Label("Places Map", systemImage: "map")
                    }

                    Button {
                        showDuplicatesCleaner = true
                    } label: {
                        Label("Duplicates Cleaner", systemImage: "square.on.square.dashed")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(Color.lvText)
                        .rotationEffect(.degrees(90))
                        .padding(6)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 10)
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
            if searchOpen {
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
                .padding(.horizontal, 16)
                .transition(.move(edge: .top).combined(with: .opacity))
            }

            // Sleek Outlined Quick-Action Buttons (inspired by Favourites / Trash pills)
            HStack(spacing: 10) {
                Button {
                    searchFocused = false
                    showPlacesMap = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "mappin.and.ellipse")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvIndigo)
                        Text("Places")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)

                Button {
                    searchFocused = false
                    showDuplicatesCleaner = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "square.on.square.dashed")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvAmber)
                        Text("Duplicates")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)

            // Compact Filter Pills + Folder + Sort Row
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([("all", "All"), ("photo", "Photos"), ("video", "Videos")], id: \.0) { val, title in
                        Button {
                            searchFocused = false
                            mediaType = val
                            Task { await loadPage(reset: true) }
                        } label: {
                            Text(title)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(mediaType == val ? Color.lvIndigo : Color.lvCard)
                                .foregroundStyle(mediaType == val ? .white : Color.lvMuted)
                                .overlay(
                                    Capsule().stroke(mediaType == val ? Color.lvIndigo : Color.lvBorder, lineWidth: 1)
                                )
                                .clipShape(Capsule())
                        }
                    }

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
                            Text(selectedSource == "All" ? "Folders" : selectedSource)
                                .font(.caption.weight(.semibold))
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 9))
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(selectedSource == "All" ? Color.lvCard : Color.lvIndigo.opacity(0.16))
                        .foregroundStyle(selectedSource == "All" ? Color.lvText : Color.lvIndigo)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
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
                        HStack(spacing: 5) {
                            Text(config.librarySort.shortLabel)
                                .font(.caption.weight(.semibold))
                            Image(systemName: "arrow.up.arrow.down")
                                .font(.caption2)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.lvCard)
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, 16)
            }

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
        .padding(.bottom, 8)
    }

    private var memoriesCarousel: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles.rectangle.stack.fill")
                    .foregroundStyle(Color.lvIndigo)
                Text("ON THIS DAY • \(memoriesDateLabel.uppercased())")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.lvIndigo)
            }
            .padding(.horizontal, 16)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(memories) { item in
                        ZStack(alignment: .bottomLeading) {
                            Rectangle()
                                .fill(Color.lvSurface)
                                .frame(width: 112, height: 140)
                                .overlay(AuthAsyncImage(pathOrURL: item.thumbUrl))
                                .clipped()

                            LinearGradient(
                                colors: [.clear, .black.opacity(0.7)],
                                startPoint: .center,
                                endPoint: .bottom
                            )

                            if let taken = item.takenAt, taken.count >= 4 {
                                Text(String(taken.prefix(4)))
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(.white)
                                    .padding(8)
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .onTapGesture {
                            memoriesLightboxItem = item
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
                    if config.showMemories && !memories.isEmpty && searchText.isEmpty && selectedSource == "All" {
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
                    } else if useTimelineGrouping {
                        let sections = groupedSections
                        LazyVGrid(columns: cols, spacing: gridSpacing, pinnedViews: [.sectionHeaders]) {
                            ForEach(sections) { section in
                                Section {
                                    ForEach(section.items) { item in
                                        gridCell(item)
                                            .onAppear {
                                                if item.id == items.last?.id, hasMore, !isLoadingMore {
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
                            ForEach(items) { item in
                                gridCell(item)
                                    .onAppear {
                                        if item.id == items.last?.id, hasMore, !isLoadingMore {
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
                        .background(Color.lvIndigo)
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
                        .fill(scrubbingSectionTitle == sec.title ? Color.lvIndigo : Color.lvMuted.opacity(0.45))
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
                RoundedRectangle(cornerRadius: corner)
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

    private func loadMemories() async {
        if let res = try? await APIClient.shared.listMemories(limit: 25) {
            memories = res.items
            memoriesDateLabel = res.dateLabel ?? "Today"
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

            VStack {
                HStack {
                    Button {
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
        } else {
            let sep = (item.fileUrl ?? "").contains("?") ? "&" : "?"
            ZoomableAuthImage(
                pathOrURL: "\(item.fileUrl ?? "")\(sep)web=1",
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