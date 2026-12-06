import SwiftUI
import AVKit
import AVFoundation

struct ActivePlaybackItem: Identifiable {
    let id: Int
    let title: String
    let streamUrl: String
    let resumeAt: Double
    let fileHint: String
    let subtitleUrl: String?
    let hasSubtitles: Bool
    var introStart: Double? = nil
    var introEnd: Double? = nil
    let seriesContext: SeriesGroup?
    let seasonKey: String?
}

struct WatchView: View {
    let pcOnline: Bool

    @AppStorage("lv_active_profile_id") private var activeProfileId: Int = 1
    @ObservedObject private var offlineManager = OfflineManager.shared
    @State private var subTab = "movies" // "movies" | "series" | "anime" | "more"
    @State private var moreFilter = "all" // "all" | "podcast" | "youtube" | "documentary" | "other"
    @State private var movies: [MovieItem] = []
    @State private var seriesList: [SeriesGroup] = []
    @State private var animeList: [SeriesGroup] = []
    @State private var moreList: [MovieItem] = []
    @State private var continueWatching: [ContinueWatchingItem] = []

    @State private var query = ""
    @State private var searchOpen = false
    @State private var isLoading = false

    @State private var selectedMovie: MovieItem? = nil
    @State private var selectedSeries: SeriesGroup? = nil
    @State private var playbackItem: ActivePlaybackItem? = nil
    @State private var showOfflineSheet = false
    @FocusState private var searchFocused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                topHeaderBar

                if !pcOnline {
                    offlineModeView
                } else {
                    controlsHeader
                    contentScroll
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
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
            .sheet(isPresented: $showOfflineSheet) {
                OfflineDownloadsSheet { offItem in
                    showOfflineSheet = false
                    Task {
                        try? await Task.sleep(nanoseconds: 350_000_000)
                        startPlayback(
                            id: offItem.id,
                            title: offItem.title,
                            streamUrl: "",
                            resumeAt: offItem.watchProgress,
                            fileHint: offItem.filename,
                            subtitleUrl: nil,
                            hasSubtitles: offItem.subtitleFilename != nil
                        )
                    }
                }
            }
            .sheet(item: $selectedMovie) { mv in
                MovieDetailSheet(
                    movie: mv,
                    onPlay: {
                        selectedMovie = nil
                        Task {
                            try? await Task.sleep(nanoseconds: 350_000_000)
                            startPlayback(
                                id: mv.id,
                                title: mv.title ?? mv.cleanTitle ?? mv.filename,
                                streamUrl: mv.streamUrl ?? "/api/movies/\(mv.id)/stream",
                                resumeAt: mv.watchProgress ?? 0,
                                fileHint: mv.filename,
                                subtitleUrl: mv.subtitleUrl,
                                hasSubtitles: mv.hasSubtitles ?? false,
                                introStart: mv.introStart,
                                introEnd: mv.introEnd
                            )
                        }
                    },
                    onChanged: {
                        selectedMovie = nil
                        Task { await loadMovies() }
                    }
                )
            }
            .sheet(item: $selectedSeries) { series in
                SeriesDetailSheet(
                    series: series,
                    onPlayEpisode: { ep, seasonKey in
                        selectedSeries = nil
                        Task {
                            try? await Task.sleep(nanoseconds: 350_000_000)
                            startPlayback(
                                id: ep.id,
                                title: "\(series.seriesTitle) — S\(seasonKey)E\(ep.episodeNumber ?? 1)",
                                streamUrl: ep.streamUrl ?? "/api/movies/\(ep.id)/stream",
                                resumeAt: ep.watchProgress ?? 0,
                                fileHint: ep.filename,
                                subtitleUrl: ep.subtitleUrl,
                                hasSubtitles: ep.hasSubtitles ?? false,
                                introStart: ep.introStart,
                                introEnd: ep.introEnd,
                                seriesContext: series,
                                seasonKey: seasonKey
                            )
                        }
                    },
                    onChanged: {
                        selectedSeries = nil
                        Task { await loadMovies() }
                    }
                )
            }
            .fullScreenCover(item: $playbackItem) { item in
                WatchPlayerView(
                    item: item,
                    onSwitchEpisode: { nextItem in
                        self.playbackItem = nextItem
                    },
                    onDismissed: {
                        self.playbackItem = nil
                        Task { await loadMovies() }
                    }
                )
            }
            .task {
                await loadMovies()
            }
            .onChange(of: activeProfileId) { _, _ in
                Task { await loadMovies() }
            }
        }
    }

    private var topHeaderBar: some View {
        HStack(spacing: 14) {
            Text("Watch")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color.lvText)

            Spacer()

            if !offlineManager.items.isEmpty {
                Button {
                    showOfflineSheet = true
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "airplane.circle.fill")
                        Text("\(offlineManager.items.count)")
                            .font(.caption.weight(.bold))
                    }
                    .foregroundStyle(Color.lvCyan)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(Color.lvCyan.opacity(0.14))
                    .clipShape(Capsule())
                }
            }

            if pcOnline {
                Button {
                    withAnimation(.spring(response: 0.28)) {
                        searchOpen.toggle()
                        if searchOpen {
                            searchFocused = true
                        } else {
                            searchFocused = false
                            if !query.isEmpty {
                                query = ""
                                Task { await loadMovies() }
                            }
                        }
                    }
                } label: {
                    Image(systemName: searchOpen ? "xmark" : "magnifyingglass")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(searchOpen ? Color.lvPrimary : Color.lvText)
                        .padding(6)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    @ViewBuilder
    private var offlineModeView: some View {
        if offlineManager.items.isEmpty {
            OfflinePCView(subtitle: "Connect Tailscale to stream Movies, TV Series & Anime, or download items while online for Travel Mode.")
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 10) {
                        Image(systemName: "airplane.circle.fill")
                            .font(.title2)
                            .foregroundStyle(Color.lvCyan)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Travel Mode • Offline Library")
                                .font(.subheadline.weight(.bold))
                                .foregroundStyle(Color.lvText)
                            Text("PC is offline • \(offlineManager.items.count) downloaded (\(ByteFormat.string(offlineManager.totalStorageBytes)))")
                                .font(.caption2)
                                .foregroundStyle(Color.lvMuted)
                        }
                        Spacer()
                    }
                    .padding(14)
                    .background(Color.lvCyan.opacity(0.12))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvCyan.opacity(0.35), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 16))

                    ForEach(offlineManager.items) { offItem in
                        HStack(spacing: 12) {
                            Image(systemName: "play.circle.fill")
                                .font(.title)
                                .foregroundStyle(Color.lvPrimary)

                            VStack(alignment: .leading, spacing: 3) {
                                Text(offItem.title)
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                Text("\(ByteFormat.string(offItem.fileSize))\(offItem.watchProgress > 10 ? " • Resume at \(formatWatchTime(offItem.watchProgress))" : "")")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                            }

                            Spacer()

                            Button(role: .destructive) {
                                offlineManager.remove(id: offItem.id)
                            } label: {
                                Image(systemName: "trash")
                                    .font(.caption)
                                    .foregroundStyle(Color.lvRose)
                                    .padding(8)
                            }
                        }
                        .padding(12)
                        .background(Color.lvCard)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .contentShape(Rectangle())
                        .onTapGesture {
                            startPlayback(
                                id: offItem.id,
                                title: offItem.title,
                                streamUrl: "",
                                resumeAt: offItem.watchProgress,
                                fileHint: offItem.filename,
                                subtitleUrl: nil,
                                hasSubtitles: offItem.subtitleFilename != nil
                            )
                        }
                    }
                }
                .padding(16)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var controlsHeader: some View {
        VStack(spacing: 10) {
            if searchOpen {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Color.lvMuted)
                    TextField("Search \(subTab)...", text: $query)
                        .font(.subheadline)
                        .foregroundStyle(Color.lvText)
                        .focused($searchFocused)
                        .submitLabel(.search)
                        .onSubmit {
                            searchFocused = false
                            Task { await loadMovies() }
                        }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            searchFocused = false
                            Task { await loadMovies() }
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
                .padding(.horizontal, 16)
                .transition(.move(edge: .top).combined(with: .opacity))
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([
                        ("movies", "Movies", movies.count),
                        ("series", "Series", seriesList.count),
                        ("anime", "Anime", animeList.count),
                        ("more", "More", moreList.count)
                    ], id: \.0) { val, title, count in
                        Button {
                            searchFocused = false
                            subTab = val
                        } label: {
                            Text("\(title) (\(count))")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 14)
                                .padding(.vertical, 9)
                                .background(subTab == val ? Color.lvPrimary : Color.lvCard.opacity(0.65))
                                .foregroundStyle(subTab == val ? .white : Color.lvText)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12)
                                        .stroke(subTab == val ? Color.lvPrimary : Color.lvBorder, lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                }
                .padding(.horizontal, 16)
            }
        }
        .padding(.bottom, 8)
    }

    private var contentScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if !continueWatching.isEmpty && query.isEmpty {
                    continueWatchingShelf
                }

                if isLoading && movies.isEmpty && seriesList.isEmpty && animeList.isEmpty {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 16) {
                        ForEach(0..<6, id: \.self) { _ in
                            VStack(alignment: .leading, spacing: 8) {
                                RoundedRectangle(cornerRadius: 18)
                                    .fill(Color.lvSurface)
                                    .aspectRatio(2 / 3, contentMode: .fit)
                                RoundedRectangle(cornerRadius: 5)
                                    .fill(Color.lvSurface)
                                    .frame(height: 12)
                                    .padding(.trailing, 30)
                            }
                            .opacity(0.75)
                        }
                    }
                } else if subTab == "movies" {
                    if movies.isEmpty {
                        emptyState("No movies found. Run Scour PC on Windows first.")
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 18) {
                            ForEach(movies) { mv in
                                posterCard(
                                    title: mv.title ?? mv.cleanTitle ?? mv.filename,
                                    subtitle: mv.releaseYear.map(String.init) ?? "Movie",
                                    posterUrl: mv.posterUrl,
                                    rating: mv.rating,
                                    badge: offlineManager.isDownloaded(mv.id) ? "Offline" : nil
                                )
                                .onTapGesture {
                                    searchFocused = false
                                    selectedMovie = mv
                                }
                            }
                        }
                    }
                } else if subTab == "more" {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach([
                                ("all", "All"),
                                ("podcast", "Podcasts"),
                                ("youtube", "YouTube"),
                                ("documentary", "Documentaries"),
                                ("other", "Other")
                            ], id: \.0) { fid, flabel in
                                Button {
                                    moreFilter = fid
                                } label: {
                                    Text(flabel)
                                        .font(.caption2.weight(.semibold))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .background(moreFilter == fid ? Color.lvPrimary.opacity(0.22) : Color.lvCard)
                                        .foregroundStyle(moreFilter == fid ? Color.lvPrimary : Color.lvMuted)
                                        .overlay(Capsule().stroke(moreFilter == fid ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                                        .clipShape(Capsule())
                                }
                            }
                        }
                    }

                    let filteredMore = moreFilter == "all"
                        ? moreList
                        : moreList.filter { ($0.mediaKind ?? "other") == moreFilter }

                    if filteredMore.isEmpty {
                        emptyState("No Podcasts, YouTube, or Documentaries here yet. Open any video to assign it to a category.")
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 18) {
                            ForEach(filteredMore) { mv in
                                posterCard(
                                    title: mv.title ?? mv.cleanTitle ?? mv.filename,
                                    subtitle: (mv.mediaKind ?? "other").capitalized,
                                    posterUrl: mv.posterUrl,
                                    rating: mv.rating,
                                    badge: (mv.mediaKind ?? "other").capitalized
                                )
                                .onTapGesture {
                                    searchFocused = false
                                    selectedMovie = mv
                                }
                            }
                        }
                    }
                } else {
                    let list = subTab == "anime" ? animeList : seriesList
                    if list.isEmpty {
                        emptyState("No \(subTab == "anime" ? "Anime" : "TV Series") found yet.")
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 18) {
                            ForEach(list) { show in
                                posterCard(
                                    title: show.seriesTitle,
                                    subtitle: "\(show.episodeCount) episodes",
                                    posterUrl: show.posterUrl,
                                    rating: show.rating,
                                    badge: "\(show.seasonCount)S • \(show.episodeCount)E"
                                )
                                .onTapGesture {
                                    searchFocused = false
                                    selectedSeries = show
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 28)
        }
        .scrollDismissesKeyboard(.immediately)
        .refreshable {
            await loadMovies()
        }
    }

    private var continueWatchingShelf: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("CONTINUE WATCHING")
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color.lvPrimary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(continueWatching) { cw in
                        let pct = cw.duration > 0 ? min(0.98, cw.watchProgress / cw.duration) : 0.25
                        VStack(alignment: .leading, spacing: 6) {
                            ZStack(alignment: .bottom) {
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .frame(width: 170, height: 96)
                                    .overlay(
                                        AuthAsyncImage(pathOrURL: cw.posterUrl)
                                    )
                                    .clipped()
                                    .overlay(
                                        Image(systemName: "play.circle.fill")
                                            .font(.system(size: 32))
                                            .foregroundStyle(.white.opacity(0.9))
                                    )

                                ProgressView(value: pct)
                                    .tint(Color.lvPrimary)
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                            Text(cw.title)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.lvText)
                                .lineLimit(1)
                            Text(formatWatchTime(cw.watchProgress))
                                .font(.caption2)
                                .foregroundStyle(Color.lvMuted)
                        }
                        .frame(width: 170)
                        .onTapGesture {
                            searchFocused = false
                            let context = findSeriesContext(forEpisodeId: cw.id)
                            startPlayback(
                                id: cw.id,
                                title: cw.episodeLabel?.isEmpty == false ? "\(cw.title) — \(cw.episodeLabel!)" : cw.title,
                                streamUrl: cw.streamUrl,
                                resumeAt: cw.watchProgress,
                                fileHint: cw.currentPath ?? "",
                                subtitleUrl: cw.subtitleUrl,
                                hasSubtitles: cw.hasSubtitles ?? false,
                                seriesContext: context?.0,
                                seasonKey: context?.1
                            )
                        }
                    }
                }
            }
        }
    }

    private func findSeriesContext(forEpisodeId episodeId: Int) -> (SeriesGroup, String)? {
        for show in (seriesList + animeList) {
            for (sKey, eps) in show.seasons {
                if eps.contains(where: { $0.id == episodeId }) {
                    return (show, sKey)
                }
            }
        }
        return nil
    }

    private func posterCard(title: String, subtitle: String, posterUrl: String?, rating: Double?, badge: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Rectangle()
                .fill(Color.lvSurface)
                .aspectRatio(2 / 3, contentMode: .fit)
                .overlay {
                    if let poster = posterUrl, !poster.isEmpty {
                        AuthAsyncImage(pathOrURL: poster)
                    } else {
                        Image(systemName: "film")
                            .font(.system(size: 30))
                            .foregroundStyle(Color.lvPrimary)
                    }
                }
                .clipped()
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .overlay(
                    RoundedRectangle(cornerRadius: 18)
                        .stroke(Color.lvBorder.opacity(0.6), lineWidth: 1)
                )
                .overlay(alignment: .topTrailing) {
                    if let r = rating, r > 0 {
                        HStack(spacing: 3) {
                            Image(systemName: "star.fill")
                                .foregroundStyle(.yellow)
                            Text(String(format: "%.1f", r))
                        }
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 4)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .padding(8)
                    }
                }
                .overlay(alignment: .bottomLeading) {
                    if let b = badge {
                        Text(b)
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(.ultraThinMaterial)
                            .clipShape(Capsule())
                            .padding(8)
                    }
                }

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.lvText)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
                    .lineLimit(1)
            }
            .padding(.horizontal, 2)
        }
    }

    private func emptyState(_ text: String) -> some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(Color.lvMuted)
            .frame(maxWidth: .infinity)
            .padding(40)
            .background(Color.lvCard)
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvBorder, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 18))
    }

    @MainActor
    private func startPlayback(
        id: Int,
        title: String,
        streamUrl: String,
        resumeAt: Double,
        fileHint: String,
        subtitleUrl: String? = nil,
        hasSubtitles: Bool = false,
        introStart: Double? = nil,
        introEnd: Double? = nil,
        seriesContext: SeriesGroup? = nil,
        seasonKey: String? = nil
    ) {
        playbackItem = ActivePlaybackItem(
            id: id,
            title: title,
            streamUrl: streamUrl,
            resumeAt: resumeAt > 10 ? resumeAt : 0,
            fileHint: fileHint,
            subtitleUrl: subtitleUrl,
            hasSubtitles: hasSubtitles,
            introStart: introStart,
            introEnd: introEnd,
            seriesContext: seriesContext,
            seasonKey: seasonKey
        )
    }

    private func loadMovies() async {
        guard pcOnline else { return }
        isLoading = true
        if let res = try? await APIClient.shared.listMovies(query: query, profileId: activeProfileId) {
            movies = res.movies
            seriesList = res.series
            animeList = res.anime
            moreList = res.more ?? []
            continueWatching = res.continueWatching
        }
        isLoading = false
    }
}

// MARK: - Offline Travel Downloads Sheet
struct OfflineDownloadsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var offlineManager = OfflineManager.shared
    let onPlay: (OfflineMediaItem) -> Void

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                if offlineManager.items.isEmpty {
                    Spacer()
                    Image(systemName: "airplane")
                        .font(.system(size: 40))
                        .foregroundStyle(Color.lvMuted)
                    Text("No Offline Downloads")
                        .font(.headline)
                        .foregroundStyle(Color.lvText)
                    Spacer()
                } else {
                    HStack {
                        Text("\(offlineManager.items.count) item(s) • \(ByteFormat.string(offlineManager.totalStorageBytes)) used")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvCyan)
                        Spacer()
                    }
                    .padding(.horizontal, 16)

                    List {
                        ForEach(offlineManager.items) { item in
                            HStack(spacing: 12) {
                                Image(systemName: "play.circle.fill")
                                    .font(.title2)
                                    .foregroundStyle(Color.lvPrimary)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.title)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                        .lineLimit(1)
                                    Text("\(ByteFormat.string(item.fileSize))\(item.watchProgress > 10 ? " • \(formatWatchTime(item.watchProgress))" : "")")
                                        .font(.caption2)
                                        .foregroundStyle(Color.lvMuted)
                                }
                                Spacer()
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                onPlay(item)
                            }
                            .swipeActions(edge: .trailing) {
                                Button("Delete", role: .destructive) {
                                    offlineManager.remove(id: item.id)
                                }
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
            .navigationTitle("Travel Mode Downloads")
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

// MARK: - Cinematic Detail Sheets
struct MovieDetailSheet: View {
    let movie: MovieItem
    let onPlay: () -> Void
    let onChanged: () -> Void

    @ObservedObject private var offlineManager = OfflineManager.shared

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ZStack(alignment: .bottomLeading) {
                    Rectangle()
                        .fill(Color.lvSurface)
                        .frame(height: 220)
                        .overlay(
                            AuthAsyncImage(pathOrURL: movie.backdropUrl ?? movie.posterUrl)
                                .blur(radius: movie.backdropUrl != nil ? 0 : 8)
                        )
                        .clipped()
                        .overlay(
                            LinearGradient(
                                colors: [.clear, Color.lvBg.opacity(0.6), Color.lvBg],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )

                    HStack(alignment: .bottom, spacing: 14) {
                        Rectangle()
                            .fill(Color.lvSurface)
                            .frame(width: 96, height: 142)
                            .overlay(AuthAsyncImage(pathOrURL: movie.posterUrl))
                            .clipped()
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .shadow(color: .black.opacity(0.45), radius: 10, y: 4)

                        VStack(alignment: .leading, spacing: 6) {
                            Text(movie.title ?? movie.cleanTitle ?? movie.filename)
                                .font(.title3.weight(.bold))
                                .foregroundStyle(Color.lvText)
                                .lineLimit(2)

                            HStack(spacing: 8) {
                                Text(movie.releaseYear.map(String.init) ?? "Movie")
                                if let rt = movie.runtime, rt > 0 {
                                    Text("• \(rt)m")
                                }
                                if let r = movie.rating, r > 0 {
                                    HStack(spacing: 3) {
                                        Image(systemName: "star.fill").foregroundStyle(.yellow)
                                        Text(String(format: "%.1f", r))
                                    }
                                    .fontWeight(.semibold)
                                    .foregroundStyle(Color.lvText)
                                }
                            }
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)

                            if movie.hasSubtitles == true {
                                Label("Subtitles Ready", systemImage: "captions.bubble.fill")
                                    .font(.caption2.weight(.semibold))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(Color.lvCyan.opacity(0.18))
                                    .foregroundStyle(Color.lvCyan)
                                    .clipShape(Capsule())
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.bottom, 8)
                }

                VStack(alignment: .leading, spacing: 16) {
                    if let genres = movie.genres, !genres.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(genres, id: \.self) { g in
                                    Text(g)
                                        .font(.caption2.weight(.semibold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(Color.lvSurface)
                                        .foregroundStyle(Color.lvText)
                                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                        .clipShape(Capsule())
                                }
                            }
                        }
                    }

                    Text(movie.overview?.isEmpty == false ? movie.overview! : "Stored locally on your Windows PC.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                        .lineSpacing(3)

                    HStack(spacing: 10) {
                        Button(action: onPlay) {
                            HStack {
                                Image(systemName: "play.fill")
                                Text((movie.watchProgress ?? 0) > 10 && movie.watchCompleted != true
                                     ? "Resume (\(formatWatchTime(movie.watchProgress ?? 0)))"
                                     : "Watch Now")
                            }
                            .font(.subheadline.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(LinearGradient.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                        }

                        Button {
                            if offlineManager.isDownloaded(movie.id) {
                                offlineManager.remove(id: movie.id)
                            } else {
                                Task {
                                    await offlineManager.download(
                                        id: movie.id,
                                        title: movie.title ?? movie.cleanTitle ?? movie.filename,
                                        filename: movie.filename,
                                        streamUrl: movie.streamUrl ?? "/api/movies/\(movie.id)/stream",
                                        subtitleUrl: movie.hasSubtitles == true ? movie.subtitleUrl : nil,
                                        posterUrl: movie.posterUrl,
                                        initialProgress: movie.watchProgress ?? 0,
                                        duration: movie.duration ?? 0
                                    )
                                }
                            }
                        } label: {
                            Group {
                                if offlineManager.isDownloading(movie.id) {
                                    ProgressView().tint(Color.lvCyan)
                                } else if offlineManager.isDownloaded(movie.id) {
                                    Image(systemName: "checkmark.icloud.fill")
                                        .foregroundStyle(Color.lvEmerald)
                                } else {
                                    Image(systemName: "arrow.down.circle.fill")
                                        .foregroundStyle(Color.lvCyan)
                                }
                            }
                            .font(.title3)
                            .frame(width: 52, height: 48)
                            .background(Color.lvSurface)
                            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                        .disabled(offlineManager.isDownloading(movie.id))
                    }

                    if let cast = movie.cast, !cast.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("TOP CAST")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(Color.lvMuted)

                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 12) {
                                    ForEach(cast.indices, id: \.self) { idx in
                                        let actor = cast[idx]
                                        VStack(spacing: 5) {
                                            Circle()
                                                .fill(Color.lvSurface)
                                                .frame(width: 56, height: 56)
                                                .overlay(AuthAsyncImage(pathOrURL: actor.profile))
                                                .clipShape(Circle())
                                            Text(actor.name ?? "")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(Color.lvText)
                                                .lineLimit(1)
                                            if let ch = actor.character, !ch.isEmpty {
                                                Text(ch)
                                                    .font(.system(size: 10))
                                                    .foregroundStyle(Color.lvMuted)
                                                    .lineLimit(1)
                                            }
                                        }
                                        .frame(width: 72)
                                    }
                                }
                            }
                        }
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach([
                                ("movie", "Movie"),
                                ("series", "Series"),
                                ("anime", "Anime"),
                                ("podcast", "Podcast"),
                                ("youtube", "YouTube"),
                                ("documentary", "Documentary"),
                                ("other", "Other")
                            ], id: \.0) { kind, label in
                                Button(label) {
                                    Task {
                                        try? await APIClient.shared.setMovieKind(movieId: movie.id, kind: kind)
                                        onChanged()
                                    }
                                }
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(movie.mediaKind == kind ? Color.lvPrimary.opacity(0.25) : Color.lvSurface)
                                .foregroundStyle(movie.mediaKind == kind ? Color.lvPrimary : Color.lvMuted)
                                .clipShape(Capsule())
                            }
                            Button("Exclude", role: .destructive) {
                                Task {
                                    try? await APIClient.shared.excludeMovieFolder(movieId: movie.id)
                                    onChanged()
                                }
                            }
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 10)
                        }
                    }
                }
                .padding(18)
            }
        }
        .background(Color.lvBg.ignoresSafeArea())
        .presentationDetents([.large])
    }
}

struct SeriesDetailSheet: View {
    let series: SeriesGroup
    let onPlayEpisode: (EpisodeItem, String) -> Void
    let onChanged: () -> Void

    @ObservedObject private var offlineManager = OfflineManager.shared
    @State private var activeSeason: String = "1"

    private var sortedSeasons: [String] {
        series.seasons.keys.sorted { (Int($0) ?? 999) < (Int($1) ?? 999) }
    }

    private var nextUnwatched: (EpisodeItem, String)? {
        for sKey in sortedSeasons {
            for ep in (series.seasons[sKey] ?? []) {
                if ep.watchCompleted != true {
                    return (ep, sKey)
                }
            }
        }
        if let firstSeason = sortedSeasons.first, let firstEp = series.seasons[firstSeason]?.first {
            return (firstEp, firstSeason)
        }
        return nil
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ZStack(alignment: .bottomLeading) {
                    Rectangle()
                        .fill(Color.lvSurface)
                        .frame(height: 200)
                        .overlay(
                            AuthAsyncImage(pathOrURL: series.backdropUrl ?? series.posterUrl)
                                .blur(radius: series.backdropUrl != nil ? 0 : 8)
                        )
                        .clipped()
                        .overlay(
                            LinearGradient(
                                colors: [.clear, Color.lvBg.opacity(0.65), Color.lvBg],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )

                    HStack(alignment: .bottom, spacing: 14) {
                        Rectangle()
                            .fill(Color.lvSurface)
                            .frame(width: 86, height: 128)
                            .overlay(AuthAsyncImage(pathOrURL: series.posterUrl))
                            .clipped()
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .shadow(color: .black.opacity(0.45), radius: 10, y: 4)

                        VStack(alignment: .leading, spacing: 5) {
                            Text(series.seriesTitle)
                                .font(.title3.weight(.bold))
                                .foregroundStyle(Color.lvText)
                                .lineLimit(2)

                            HStack(spacing: 8) {
                                Text("\(series.seasonCount)S • \(series.episodeCount) Ep")
                                if let r = series.rating, r > 0 {
                                    HStack(spacing: 3) {
                                        Image(systemName: "star.fill").foregroundStyle(.yellow)
                                        Text(String(format: "%.1f", r))
                                    }
                                    .fontWeight(.semibold)
                                    .foregroundStyle(Color.lvText)
                                }
                            }
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.bottom, 8)
                }

                VStack(alignment: .leading, spacing: 14) {
                    if let genres = series.genres, !genres.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(genres, id: \.self) { g in
                                    Text(g)
                                        .font(.caption2.weight(.semibold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(Color.lvSurface)
                                        .foregroundStyle(Color.lvText)
                                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                        .clipShape(Capsule())
                                }
                            }
                        }
                    }

                    if let ov = series.overview, !ov.isEmpty {
                        Text(ov)
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                            .lineLimit(4)
                    }

                    if let (nextEp, nextS) = nextUnwatched {
                        Button {
                            onPlayEpisode(nextEp, nextS)
                        } label: {
                            HStack {
                                Image(systemName: "play.fill")
                                if (nextEp.watchProgress ?? 0) > 10 {
                                    Text("Resume S\(nextS)E\(nextEp.episodeNumber ?? 1) (\(formatWatchTime(nextEp.watchProgress ?? 0)))")
                                } else {
                                    Text("Play Next Unwatched (S\(nextS)E\(nextEp.episodeNumber ?? 1))")
                                }
                            }
                            .font(.subheadline.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 13)
                            .background(LinearGradient.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(sortedSeasons, id: \.self) { sKey in
                                Button("Season \(sKey)") {
                                    activeSeason = sKey
                                }
                                .font(.caption.weight(.bold))
                                .padding(.horizontal, 14)
                                .padding(.vertical, 8)
                                .background(activeSeason == sKey ? Color.lvPrimary : Color.lvSurface)
                                .foregroundStyle(activeSeason == sKey ? .white : Color.lvText)
                                .clipShape(Capsule())
                            }
                        }
                    }

                    VStack(spacing: 8) {
                        ForEach(series.seasons[activeSeason] ?? []) { ep in
                            let dur = ep.duration ?? 0
                            let prog = ep.watchProgress ?? 0
                            let pct = (dur > 0 && prog > 10 && ep.watchCompleted != true) ? min(0.98, prog / dur) : 0
                            HStack(spacing: 8) {
                                Button {
                                    onPlayEpisode(ep, activeSeason)
                                } label: {
                                    VStack(spacing: 8) {
                                        HStack(spacing: 12) {
                                            Text("E\(ep.episodeNumber ?? 1)")
                                                .font(.caption.weight(.bold))
                                                .frame(width: 36, height: 36)
                                                .background(ep.watchCompleted == true ? Color.lvEmerald.opacity(0.18) : Color.lvPrimary.opacity(0.16))
                                                .foregroundStyle(ep.watchCompleted == true ? Color.lvEmerald : Color.lvPrimary)
                                                .clipShape(RoundedRectangle(cornerRadius: 10))

                                            VStack(alignment: .leading, spacing: 3) {
                                                HStack(spacing: 6) {
                                                    Text(ep.episodeTitle ?? ep.filename)
                                                        .font(.caption.weight(.semibold))
                                                        .foregroundStyle(Color.lvText)
                                                        .lineLimit(1)
                                                    if ep.hasSubtitles == true {
                                                        Text("SUB")
                                                            .font(.system(size: 9, weight: .bold))
                                                            .padding(.horizontal, 5)
                                                            .padding(.vertical, 2)
                                                            .background(Color.lvCyan.opacity(0.2))
                                                            .foregroundStyle(Color.lvCyan)
                                                            .clipShape(Capsule())
                                                    }
                                                }
                                                if ep.watchCompleted == true {
                                                    Text("Watched")
                                                        .font(.caption2)
                                                        .foregroundStyle(Color.lvEmerald)
                                                } else if prog > 10 {
                                                    Text("Resume at \(formatWatchTime(prog))")
                                                        .font(.caption2)
                                                        .foregroundStyle(Color.lvPrimary)
                                                } else {
                                                    Text(ep.filename)
                                                        .font(.caption2)
                                                        .foregroundStyle(Color.lvMuted)
                                                        .lineLimit(1)
                                                }
                                            }

                                            Spacer()

                                            Image(systemName: ep.watchCompleted == true ? "checkmark.circle.fill" : "play.circle.fill")
                                                .font(.title3)
                                                .foregroundStyle(ep.watchCompleted == true ? Color.lvEmerald : Color.lvPrimary)
                                        }

                                        if pct > 0 {
                                            ProgressView(value: pct)
                                                .tint(Color.lvPrimary)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)

                                Button {
                                    if offlineManager.isDownloaded(ep.id) {
                                        offlineManager.remove(id: ep.id)
                                    } else {
                                        Task {
                                            await offlineManager.download(
                                                id: ep.id,
                                                title: "\(series.seriesTitle) — S\(activeSeason)E\(ep.episodeNumber ?? 1)",
                                                filename: ep.filename,
                                                streamUrl: ep.streamUrl ?? "/api/movies/\(ep.id)/stream",
                                                subtitleUrl: ep.hasSubtitles == true ? ep.subtitleUrl : nil,
                                                posterUrl: series.posterUrl,
                                                initialProgress: ep.watchProgress ?? 0,
                                                duration: ep.duration ?? 0
                                            )
                                        }
                                    }
                                } label: {
                                    Group {
                                        if offlineManager.isDownloading(ep.id) {
                                            ProgressView().scaleEffect(0.75)
                                        } else if offlineManager.isDownloaded(ep.id) {
                                            Image(systemName: "checkmark.icloud.fill")
                                                .foregroundStyle(Color.lvEmerald)
                                        } else {
                                            Image(systemName: "arrow.down.circle")
                                                .foregroundStyle(Color.lvCyan)
                                        }
                                    }
                                    .font(.title3)
                                    .padding(6)
                                }
                                .disabled(offlineManager.isDownloading(ep.id))
                            }
                            .padding(12)
                            .background(Color.lvCard)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }

                    HStack(spacing: 8) {
                        ForEach(["movie", "series", "anime"], id: \.self) { kind in
                            Button(kind.capitalized) {
                                Task {
                                    try? await APIClient.shared.setMovieKind(movieId: series.primaryId, kind: kind)
                                    onChanged()
                                }
                            }
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(series.mediaKind == kind ? Color.lvPrimary.opacity(0.25) : Color.lvSurface)
                            .foregroundStyle(series.mediaKind == kind ? Color.lvPrimary : Color.lvMuted)
                            .clipShape(Capsule())
                        }
                        Spacer()
                        Button("Exclude", role: .destructive) {
                            Task {
                                try? await APIClient.shared.excludeMovieFolder(movieId: series.primaryId)
                                onChanged()
                            }
                        }
                        .font(.caption2.weight(.bold))
                    }
                    .padding(.top, 4)
                }
                .padding(18)
            }
        }
        .background(Color.lvBg.ignoresSafeArea())
        .presentationDetents([.large])
        .onAppear {
            if let first = sortedSeasons.first {
                activeSeason = first
            }
        }
    }
}

// MARK: - WebVTT Subtitle Parser
private struct SubtitleCue {
    let start: Double
    let end: Double
    let text: String
}

private enum WebVTTParser {
    static func parse(_ raw: String) -> [SubtitleCue] {
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        let blocks = normalized.components(separatedBy: "\n\n")
        var cues: [SubtitleCue] = []

        for block in blocks {
            let lines = block.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
            guard let timingIdx = lines.firstIndex(where: { $0.contains("-->") }) else { continue }
            let timingLine = lines[timingIdx]
            let parts = timingLine.components(separatedBy: "-->")
            guard parts.count >= 2 else { continue }

            let startSec = parseTimestamp(parts[0])
            let endPart = parts[1].trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? ""
            let endSec = parseTimestamp(endPart)
            guard let s = startSec, let e = endSec, e > s else { continue }

            let bodyLines = lines[(timingIdx + 1)...].joined(separator: "\n")
            let cleaned = bodyLines
                .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
                cues.append(SubtitleCue(start: s, end: e, text: cleaned))
            }
        }
        return cues
    }

    private static func parseTimestamp(_ raw: String) -> Double? {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        let parts = trimmed.replacingOccurrences(of: ",", with: ".").split(separator: ":")
        if parts.count == 3,
           let h = Double(parts[0]),
           let m = Double(parts[1]),
           let s = Double(parts[2]) {
            return h * 3600 + m * 60 + s
        }
        if parts.count == 2,
           let m = Double(parts[0]),
           let s = Double(parts[1]) {
            return m * 60 + s
        }
        return nil
    }
}

// MARK: - Full-Screen Video Player (Smart HLS, Tracks, Quality, HDR Tone-Map, Skip Intro & SyncPlay)
struct WatchPlayerView: View {
    let item: ActivePlaybackItem
    let onSwitchEpisode: (ActivePlaybackItem) -> Void
    let onDismissed: () -> Void

    @AppStorage("lv_active_profile_id") private var activeProfileId: Int = 1
    @State private var player: AVPlayer? = nil
    @State private var transcode = false
    @State private var hlsMode = "full_transcode"
    @State private var quality = "original"
    @State private var selectedAudioTrack = 0
    @State private var toneMap = false
    @State private var tracksInfo: MovieTracksResponse? = nil
    @State private var hasAttemptedFullTranscodeFallback = false

    @State private var introStartState: Double? = nil
    @State private var introEndState: Double? = nil

    @State private var isPlayingOffline = false
    @State private var activeHLSPlaylist: String? = nil
    @State private var timeObserver: Any? = nil
    @State private var statusObserver: NSKeyValueObservation? = nil
    @State private var rateObserver: NSKeyValueObservation? = nil
    @State private var failedObserver: NSObjectProtocol? = nil
    @State private var currentSec: Double = 0
    @State private var lastProgressSaveAt: Date = .distantPast
    @State private var isApplyingSyncPlayUpdate = false
    @State private var errorMsg: String? = nil

    @State private var subtitleCues: [SubtitleCue] = []
    @State private var subtitlesEnabled = true

    @State private var syncPlayRoom: SyncPlayRoom? = nil
    @State private var showJoinSyncPlay = false
    @State private var joinCodeInput = ""

    private var effectiveResumeSec: Double {
        currentSec > 5 ? currentSec : item.resumeAt
    }

    private var nextEpisode: (EpisodeItem, String)? {
        guard let series = item.seriesContext, let sKey = item.seasonKey else { return nil }
        let seasonKeys = series.seasons.keys.sorted { (Int($0) ?? 999) < (Int($1) ?? 999) }
        let eps = series.seasons[sKey] ?? []
        if let idx = eps.firstIndex(where: { $0.id == item.id }), idx + 1 < eps.count {
            return (eps[idx + 1], sKey)
        }
        if let sIdx = seasonKeys.firstIndex(of: sKey), sIdx + 1 < seasonKeys.count {
            let nextS = seasonKeys[sIdx + 1]
            if let firstEp = series.seasons[nextS]?.first {
                return (firstEp, nextS)
            }
        }
        return nil
    }

    private var activeSubtitleText: String? {
        guard subtitlesEnabled, !subtitleCues.isEmpty else { return nil }
        return subtitleCues.first(where: { currentSec >= $0.start && currentSec <= $0.end })?.text
    }

    private var showSkipIntro: Bool {
        guard let s = introStartState, let e = introEndState else { return false }
        return currentSec >= s && currentSec < e
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if let errorMsg {
                VStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.largeTitle)
                        .foregroundStyle(Color.lvAmber)
                    Text(errorMsg)
                        .font(.caption)
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 28)
                    if !isPlayingOffline {
                        HStack(spacing: 10) {
                            Button("Retry Full Transcode") {
                                hlsMode = "full_transcode"
                                transcode = true
                                Task { await setupPlayer(startAt: effectiveResumeSec) }
                            }
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 9)
                            .background(Color.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())

                            Button("Try Direct") {
                                transcode = false
                                Task { await setupPlayer(startAt: effectiveResumeSec) }
                            }
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 9)
                            .background(Color.white.opacity(0.18))
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                        }
                    }
                }
            } else if let player = player {
                NativeAVPlayerView(player: player)
                    .padding(.top, 54)
            } else {
                ProgressView(transcode ? "Preparing video stream..." : "Loading video...")
                    .tint(.white)
                    .foregroundStyle(.white)
            }

            if let subText = activeSubtitleText {
                VStack {
                    Spacer()
                    Text(subText)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(Color.black.opacity(0.72))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .padding(.horizontal, 24)
                        .padding(.bottom, 76)
                }
                .allowsHitTesting(false)
            }

            if showSkipIntro, let introEnd = introEndState {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Button {
                            if transcode {
                                Task { await setupPlayer(startAt: introEnd) }
                            } else {
                                player?.seek(to: CMTime(seconds: introEnd, preferredTimescale: 1))
                            }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "forward.fill")
                                Text("Skip Intro")
                            }
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 9)
                            .background(Color.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                            .shadow(radius: 6)
                        }
                        .padding(.trailing, 20)
                        .padding(.bottom, 78)
                    }
                }
            }

            VStack {
                HStack(spacing: 8) {
                    Button {
                        Task {
                            await saveProgress()
                            await cleanupPlayerAsync()
                            onDismissed()
                        }
                    } label: {
                        Image(systemName: "arrow.left")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(10)
                            .background(.ultraThinMaterial)
                            .clipShape(Circle())
                    }

                    Text(item.title)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)

                    Spacer()

                    if let room = syncPlayRoom {
                        Text("Sync: \(room.code)")
                            .font(.caption2.weight(.bold).monospaced())
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(Color.lvEmerald.opacity(0.25))
                            .foregroundStyle(Color.lvEmerald)
                            .clipShape(Capsule())
                    }

                    if !subtitleCues.isEmpty {
                        Button {
                            subtitlesEnabled.toggle()
                        } label: {
                            Text("CC")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 6)
                                .background(subtitlesEnabled ? Color.lvCyan : Color.white.opacity(0.15))
                                .foregroundStyle(subtitlesEnabled ? .black : .white)
                                .clipShape(Capsule())
                        }
                    }

                    if !isPlayingOffline {
                        Menu {
                            Menu("Quality (\(quality))") {
                                ForEach(["original", "1080p", "720p", "480p"], id: \.self) { q in
                                    Button {
                                        quality = q
                                        if q != "original" {
                                            hlsMode = "full_transcode"
                                            transcode = true
                                        }
                                        Task { await setupPlayer(startAt: effectiveResumeSec) }
                                    } label: {
                                        Label(q, systemImage: quality == q ? "checkmark" : "film")
                                    }
                                }
                            }

                            Button {
                                hlsMode = "full_transcode"
                                transcode = true
                                Task { await setupPlayer(startAt: effectiveResumeSec) }
                            } label: {
                                Label("Compatibility Mode (Full Transcode)", systemImage: hlsMode == "full_transcode" && transcode ? "checkmark.circle.fill" : "wrench.and.screwdriver")
                            }

                            if let audios = tracksInfo?.audioTracks, audios.count > 1 {
                                Menu("Audio Track") {
                                    ForEach(audios) { tr in
                                        Button {
                                            selectedAudioTrack = tr.index
                                            hlsMode = "full_transcode"
                                            transcode = true
                                            Task { await setupPlayer(startAt: effectiveResumeSec) }
                                        } label: {
                                            Label(tr.title, systemImage: selectedAudioTrack == tr.index ? "checkmark" : "speaker.wave.2")
                                        }
                                    }
                                }
                            }

                            if let subs = tracksInfo?.subtitleTracks, !subs.isEmpty {
                                Menu("Embedded Subtitles") {
                                    ForEach(subs) { st in
                                        Button(st.title) {
                                            Task {
                                                if let vtt = await APIClient.shared.fetchSubtitles(pathOrURL: "/api/movies/\(item.id)/subtitles?track=\(st.index)") {
                                                    subtitleCues = WebVTTParser.parse(vtt)
                                                    subtitlesEnabled = true
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            Button {
                                toneMap.toggle()
                                hlsMode = "full_transcode"
                                transcode = true
                                Task { await setupPlayer(startAt: effectiveResumeSec) }
                            } label: {
                                Label(toneMap ? "HDR → SDR: ON" : "HDR → SDR: OFF", systemImage: "sun.max")
                            }

                            if introEndState == nil && currentSec > 10 && currentSec < 300 {
                                Button {
                                    let endSec = round(currentSec)
                                    Task {
                                        try? await APIClient.shared.setMovieIntro(movieId: item.id, introStart: 0, introEnd: endSec)
                                        introStartState = 0
                                        introEndState = endSec
                                    }
                                } label: {
                                    Label("Mark Intro End (\(formatWatchTime(currentSec)))", systemImage: "forward.frame")
                                }
                            }

                            Divider()

                            Button {
                                Task {
                                    syncPlayRoom = try? await APIClient.shared.createSyncPlay(movieId: item.id, hostName: AppConfig.shared.deviceName)
                                }
                            } label: {
                                Label("Start SyncPlay Room", systemImage: "person.2.wave.2")
                            }

                            Button {
                                showJoinSyncPlay = true
                            } label: {
                                Label("Join SyncPlay Code", systemImage: "number")
                            }
                        } label: {
                            Image(systemName: "slider.horizontal.3")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.white)
                                .padding(8)
                                .background(.ultraThinMaterial)
                                .clipShape(Circle())
                        }
                    }

                    if isPlayingOffline {
                        Label("Offline", systemImage: "airplane")
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color.lvCyan.opacity(0.25))
                            .foregroundStyle(Color.lvCyan)
                            .clipShape(Capsule())
                    } else {
                        Button(transcode ? "HLS: ON" : "Direct") {
                            transcode.toggle()
                            if transcode && (hlsMode == "remux" || hlsMode == "auto") {
                                hlsMode = "full_transcode"
                            }
                            Task { await setupPlayer(startAt: effectiveResumeSec) }
                        }
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(transcode ? Color.lvPrimary : Color.white.opacity(0.15))
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                    }

                    if let (nextEp, nextS) = nextEpisode {
                        Button {
                            Task {
                                await saveProgress(completed: true)
                                await cleanupPlayerAsync()
                                onSwitchEpisode(
                                    ActivePlaybackItem(
                                        id: nextEp.id,
                                        title: "\(item.seriesContext?.seriesTitle ?? "") — S\(nextS)E\(nextEp.episodeNumber ?? 1)",
                                        streamUrl: nextEp.streamUrl ?? "/api/movies/\(nextEp.id)/stream",
                                        resumeAt: nextEp.watchProgress ?? 0,
                                        fileHint: nextEp.filename,
                                        subtitleUrl: nextEp.subtitleUrl,
                                        hasSubtitles: nextEp.hasSubtitles ?? false,
                                        introStart: nextEp.introStart,
                                        introEnd: nextEp.introEnd,
                                        seriesContext: item.seriesContext,
                                        seasonKey: nextS
                                    )
                                )
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "forward.end.fill")
                                Text("Next")
                            }
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.top, 10)

                Spacer()
            }
        }
        .alert("Join SyncPlay Room", isPresented: $showJoinSyncPlay) {
            TextField("Room Code", text: $joinCodeInput)
                .textInputAutocapitalization(.characters)
            Button("Join") {
                let code = joinCodeInput.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !code.isEmpty else { return }
                Task {
                    syncPlayRoom = try? await APIClient.shared.getSyncPlay(code: code, participant: AppConfig.shared.deviceName)
                }
            }
            Button("Cancel", role: .cancel) {}
        }
        .task(id: syncPlayRoom?.code) {
            guard let code = syncPlayRoom?.code else { return }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                if let room = try? await APIClient.shared.getSyncPlay(code: code, participant: AppConfig.shared.deviceName) {
                    syncPlayRoom = room
                    if let p = player {
                        isApplyingSyncPlayUpdate = true
                        let livePos = room.livePosition ?? room.position
                        if abs(currentSec - livePos) > 2.5 {
                            await p.seek(to: CMTime(seconds: livePos, preferredTimescale: 1))
                        }
                        if room.playing && p.timeControlStatus == .paused { p.play() }
                        if !room.playing && p.timeControlStatus != .paused { p.pause() }
                        try? await Task.sleep(nanoseconds: 250_000_000)
                        isApplyingSyncPlayUpdate = false
                    }
                }
            }
        }
        .task(id: item.id) {
            hasAttemptedFullTranscodeFallback = false
            currentSec = item.resumeAt
            introStartState = item.introStart
            introEndState = item.introEnd
            isPlayingOffline = OfflineManager.shared.localVideoURL(for: item.id) != nil
            if !isPlayingOffline {
                tracksInfo = try? await APIClient.shared.getMovieTracks(movieId: item.id)
                if let rec = tracksInfo?.recommendedMode, rec != "direct" {
                    hlsMode = (item.resumeAt > 5 && rec == "remux") ? "full_transcode" : rec
                    transcode = true
                } else {
                    let needsHls = ["mkv", "avi", "wmv", "flv", "ts", "mts", "webm"].contains {
                        item.fileHint.lowercased().hasSuffix(".\($0)")
                    }
                    hlsMode = "full_transcode"
                    transcode = needsHls
                }
            } else {
                transcode = false
            }

            subtitleCues = []
            if let localSub = OfflineManager.shared.localSubtitleText(for: item.id) {
                subtitleCues = WebVTTParser.parse(localSub)
            } else if item.hasSubtitles, let subPath = item.subtitleUrl {
                if let vtt = await APIClient.shared.fetchSubtitles(pathOrURL: subPath) {
                    subtitleCues = WebVTTParser.parse(vtt)
                }
            }
            await setupPlayer(startAt: item.resumeAt)
        }
        .onDisappear {
            cleanupPlayerSync()
        }
    }

    private func setupPlayer(startAt: Double) async {
        await cleanupPlayerAsync()
        errorMsg = nil

        do {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            try? AVAudioSession.sharedInstance().setActive(true)

            let asset: AVURLAsset
            if let localURL = OfflineManager.shared.localVideoURL(for: item.id) {
                isPlayingOffline = true
                asset = AVURLAsset(url: localURL)
            } else {
                isPlayingOffline = false
                let url: URL?
                if transcode {
                    let res = try await APIClient.shared.startHLS(
                        movieId: item.id,
                        startAt: startAt,
                        mode: hlsMode,
                        quality: quality,
                        audioTrack: selectedAudioTrack,
                        toneMap: toneMap
                    )
                    if Task.isCancelled {
                        await APIClient.shared.stopHLS(playlistUrl: res.playlistUrl)
                        return
                    }
                    activeHLSPlaylist = res.playlistUrl
                    url = APIClient.shared.authenticatedURL(for: res.playlistUrl)
                } else {
                    url = APIClient.shared.authenticatedURL(for: item.streamUrl)
                }

                guard let streamURL = url else {
                    errorMsg = "Invalid video URL"
                    return
                }
                let headers = APIClient.shared.authHeaders(contentType: nil)
                asset = AVURLAsset(url: streamURL, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
            }

            guard !Task.isCancelled else {
                await cleanupPlayerAsync()
                return
            }
            let playerItem = AVPlayerItem(asset: asset)
            let avPlayer = AVPlayer(playerItem: playerItem)
            avPlayer.allowsExternalPlayback = true
            self.player = avPlayer

            statusObserver = playerItem.observe(\.status, options: [.new]) { pItem, _ in
                if pItem.status == .failed {
                    Task { @MainActor in
                        await handlePlaybackFailure(error: pItem.error, startAt: startAt)
                    }
                }
            }

            rateObserver = avPlayer.observe(\.rate, options: [.new]) { p, _ in
                Task { @MainActor in
                    guard !self.isApplyingSyncPlayUpdate, let code = self.syncPlayRoom?.code else { return }
                    let isPlaying = p.rate > 0
                    let pos = self.currentSec
                    _ = try? await APIClient.shared.updateSyncPlay(
                        code: code,
                        playing: isPlaying,
                        position: pos,
                        participant: AppConfig.shared.deviceName
                    )
                }
            }

            failedObserver = NotificationCenter.default.addObserver(
                forName: .AVPlayerItemFailedToPlayToEndTime,
                object: playerItem,
                queue: .main
            ) { notif in
                let err = notif.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
                Task { @MainActor in
                    await handlePlaybackFailure(error: err, startAt: startAt)
                }
            }

            if (isPlayingOffline || !transcode) && startAt > 5 {
                await avPlayer.seek(to: CMTime(seconds: startAt, preferredTimescale: 1))
            }

            let interval = CMTime(seconds: 0.4, preferredTimescale: 10)
            timeObserver = avPlayer.addPeriodicTimeObserver(forInterval: interval, queue: .main) { time in
                let sec = time.seconds + ((!isPlayingOffline && transcode) ? startAt : 0)
                if sec.isFinite && sec >= 0 {
                    self.currentSec = sec
                }
                let now = Date()
                if now.timeIntervalSince(self.lastProgressSaveAt) >= 5.0 {
                    self.lastProgressSaveAt = now
                    let dur = avPlayer.currentItem?.duration.seconds ?? 0
                    let validDur = dur.isFinite ? dur : 0
                    if self.isPlayingOffline {
                        OfflineManager.shared.updateOfflineProgress(id: item.id, progress: self.currentSec, duration: validDur)
                    }
                    Task {
                        try? await APIClient.shared.saveMovieProgress(
                            movieId: item.id,
                            progress: self.currentSec,
                            duration: validDur,
                            profileId: self.activeProfileId
                        )
                    }
                }
            }

            avPlayer.play()
        } catch {
            await handlePlaybackFailure(error: error, startAt: startAt)
        }
    }

    private func handlePlaybackFailure(error: Error?, startAt: Double) async {
        guard !isPlayingOffline else {
            errorMsg = error?.localizedDescription ?? "Offline playback failed."
            return
        }
        if !transcode {
            hlsMode = "full_transcode"
            transcode = true
            await setupPlayer(startAt: startAt)
        } else if hlsMode != "full_transcode" && !hasAttemptedFullTranscodeFallback {
            hasAttemptedFullTranscodeFallback = true
            hlsMode = "full_transcode"
            await setupPlayer(startAt: startAt)
        } else {
            errorMsg = error?.localizedDescription ?? "Playback failed."
        }
    }

    private func saveProgress(completed: Bool? = nil) async {
        let dur = player?.currentItem?.duration.seconds ?? 0
        let validDur = dur.isFinite ? dur : 0
        if isPlayingOffline {
            OfflineManager.shared.updateOfflineProgress(
                id: item.id,
                progress: currentSec,
                duration: validDur,
                completed: completed
            )
        }
        try? await APIClient.shared.saveMovieProgress(
            movieId: item.id,
            progress: currentSec,
            duration: validDur,
            completed: completed,
            profileId: activeProfileId
        )
    }

    private func cleanupPlayerSync() {
        statusObserver?.invalidate()
        statusObserver = nil
        rateObserver?.invalidate()
        rateObserver = nil
        if let fObs = failedObserver {
            NotificationCenter.default.removeObserver(fObs)
            failedObserver = nil
        }
        if let obs = timeObserver, let p = player {
            p.removeTimeObserver(obs)
        }
        timeObserver = nil
        player?.pause()
        player = nil
        if let playlist = activeHLSPlaylist {
            activeHLSPlaylist = nil
            Task { await APIClient.shared.stopHLS(playlistUrl: playlist) }
        }
    }

    private func cleanupPlayerAsync() async {
        statusObserver?.invalidate()
        statusObserver = nil
        rateObserver?.invalidate()
        rateObserver = nil
        if let fObs = failedObserver {
            NotificationCenter.default.removeObserver(fObs)
            failedObserver = nil
        }
        if let obs = timeObserver, let p = player {
            p.removeTimeObserver(obs)
        }
        timeObserver = nil
        player?.pause()
        player = nil
        if let playlist = activeHLSPlaylist {
            activeHLSPlaylist = nil
            await APIClient.shared.stopHLS(playlistUrl: playlist)
        }
    }
}

private func formatWatchTime(_ sec: Double) -> String {
    guard sec > 0 else { return "0:00" }
    let h = Int(sec) / 3600
    let m = (Int(sec) % 3600) / 60
    let s = Int(sec) % 60
    if h > 0 {
        return String(format: "%d:%02d:%02d", h, m, s)
    }
    return String(format: "%d:%02d", m, s)
}
