import SwiftUI
import AVKit

struct ActivePlaybackItem: Identifiable {
    let id: Int
    let title: String
    let streamUrl: String
    let resumeAt: Double
    let fileHint: String
    let seriesContext: SeriesGroup?
    let seasonKey: String?
}

struct WatchView: View {
    let pcOnline: Bool

    @State private var subTab = "movies" // "movies" | "series" | "anime"
    @State private var movies: [MovieItem] = []
    @State private var seriesList: [SeriesGroup] = []
    @State private var animeList: [SeriesGroup] = []
    @State private var continueWatching: [ContinueWatchingItem] = []

    @State private var query = ""
    @State private var isLoading = false

    @State private var selectedMovie: MovieItem? = nil
    @State private var selectedSeries: SeriesGroup? = nil
    @State private var playbackItem: ActivePlaybackItem? = nil

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !pcOnline {
                    VStack(spacing: 12) {
                        Spacer()
                        Image(systemName: "wifi.slash")
                            .font(.system(size: 38))
                            .foregroundStyle(.secondary)
                        Text("PC is Offline")
                            .font(.headline)
                        Text("Connect Tailscale to stream Movies, TV Series & Anime.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                    }
                } else {
                    controlsHeader
                    contentScroll
                }
            }
            .background(Color.black.ignoresSafeArea())
            .navigationTitle("Watch")
            .navigationBarTitleDisplayMode(.inline)
            .sheet(item: $selectedMovie) { mv in
                MovieDetailSheet(
                    movie: mv,
                    onPlay: {
                        selectedMovie = nil
                        startPlayback(
                            id: mv.id,
                            title: mv.title ?? mv.cleanTitle ?? mv.filename,
                            streamUrl: mv.streamUrl ?? "/api/movies/\(mv.id)/stream",
                            resumeAt: mv.watchProgress ?? 0,
                            fileHint: mv.filename
                        )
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
                        startPlayback(
                            id: ep.id,
                            title: "\(series.seriesTitle) — S\(seasonKey)E\(ep.episodeNumber ?? 1)",
                            streamUrl: ep.streamUrl ?? "/api/movies/\(ep.id)/stream",
                            resumeAt: ep.watchProgress ?? 0,
                            fileHint: ep.filename,
                            seriesContext: series,
                            seasonKey: seasonKey
                        )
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
        }
    }

    private var controlsHeader: some View {
        VStack(spacing: 10) {
            Picker("Category", selection: $subTab) {
                Text("Movies (\(movies.count))").tag("movies")
                Text("Series (\(seriesList.count))").tag("series")
                Text("Anime (\(animeList.count))").tag("anime")
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 14)

            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                TextField("Search \(subTab)...", text: $query)
                    .font(.subheadline)
                    .submitLabel(.search)
                    .onSubmit {
                        Task { await loadMovies() }
                    }
                if !query.isEmpty {
                    Button {
                        query = ""
                        Task { await loadMovies() }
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
            .padding(.horizontal, 14)
        }
        .padding(.vertical, 8)
    }

    private var contentScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if !continueWatching.isEmpty && query.isEmpty {
                    continueWatchingShelf
                }

                if isLoading && movies.isEmpty && seriesList.isEmpty && animeList.isEmpty {
                    ProgressView("Loading library...")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 50)
                } else if subTab == "movies" {
                    if movies.isEmpty {
                        emptyState("No movies found. Run Scour PC on Windows first.")
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 14) {
                            ForEach(movies) { mv in
                                posterCard(
                                    title: mv.title ?? mv.cleanTitle ?? mv.filename,
                                    subtitle: mv.releaseYear.map(String.init) ?? "Movie",
                                    posterUrl: mv.posterUrl,
                                    rating: mv.rating,
                                    badge: nil
                                )
                                .onTapGesture { selectedMovie = mv }
                            }
                        }
                    }
                } else {
                    let list = subTab == "anime" ? animeList : seriesList
                    if list.isEmpty {
                        emptyState("No \(subTab == "anime" ? "Anime" : "TV Series") found yet.")
                    } else {
                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 14) {
                            ForEach(list) { show in
                                posterCard(
                                    title: show.seriesTitle,
                                    subtitle: "\(show.episodeCount) episodes",
                                    posterUrl: show.posterUrl,
                                    rating: show.rating,
                                    badge: "\(show.seasonCount)S • \(show.episodeCount)E"
                                )
                                .onTapGesture { selectedSeries = show }
                            }
                        }
                    }
                }
            }
            .padding(14)
        }
        .refreshable {
            await loadMovies()
        }
    }

    private var continueWatchingShelf: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("CONTINUE WATCHING")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.indigo)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(continueWatching) { cw in
                        let pct = cw.duration > 0 ? min(0.98, cw.watchProgress / cw.duration) : 0.25
                        VStack(alignment: .leading, spacing: 6) {
                            ZStack(alignment: .bottom) {
                                AuthAsyncImage(pathOrURL: cw.posterUrl)
                                    .frame(width: 170, height: 96)
                                    .clipped()
                                    .overlay(
                                        Image(systemName: "play.circle.fill")
                                            .font(.system(size: 32))
                                            .foregroundStyle(.white.opacity(0.9))
                                    )

                                ProgressView(value: pct)
                                    .tint(.indigo)
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                            Text(cw.title)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                            Text(formatWatchTime(cw.watchProgress))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        .frame(width: 170)
                        .onTapGesture {
                            startPlayback(
                                id: cw.id,
                                title: cw.episodeLabel?.isEmpty == false ? "\(cw.title) — \(cw.episodeLabel!)" : cw.title,
                                streamUrl: cw.streamUrl,
                                resumeAt: cw.watchProgress,
                                fileHint: cw.currentPath ?? ""
                            )
                        }
                    }
                }
            }
        }
    }

    private func posterCard(title: String, subtitle: String, posterUrl: String?, rating: Double?, badge: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                if let poster = posterUrl, !poster.isEmpty {
                    AuthAsyncImage(pathOrURL: poster)
                } else {
                    Rectangle()
                        .fill(Color(white: 0.12))
                        .overlay(
                            Image(systemName: "film")
                                .font(.system(size: 30))
                                .foregroundStyle(.indigo)
                        )
                }
            }
            .aspectRatio(2 / 3, contentMode: .fill)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(alignment: .topTrailing) {
                if let r = rating, r > 0 {
                    HStack(spacing: 3) {
                        Image(systemName: "star.fill")
                            .foregroundStyle(.yellow)
                        Text(String(format: "%.1f", r))
                    }
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 4)
                    .background(.ultraThinMaterial)
                    .clipShape(Capsule())
                    .padding(7)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if let b = badge {
                    Text(b)
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .padding(7)
                }
            }

            Text(title)
                .font(.caption.weight(.bold))
                .foregroundStyle(.white)
                .lineLimit(1)
            Text(subtitle)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private func emptyState(_ text: String) -> some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
            .padding(40)
            .background(Color(white: 0.08))
            .clipShape(RoundedRectangle(cornerRadius: 20))
    }

    private func startPlayback(
        id: Int,
        title: String,
        streamUrl: String,
        resumeAt: Double,
        fileHint: String,
        seriesContext: SeriesGroup? = nil,
        seasonKey: String? = nil
    ) {
        playbackItem = ActivePlaybackItem(
            id: id,
            title: title,
            streamUrl: streamUrl,
            resumeAt: resumeAt > 10 ? resumeAt : 0,
            fileHint: fileHint,
            seriesContext: seriesContext,
            seasonKey: seasonKey
        )
    }

    private func loadMovies() async {
        guard pcOnline else { return }
        isLoading = true
        if let res = try? await APIClient.shared.listMovies(query: query) {
            movies = res.movies
            seriesList = res.series
            animeList = res.anime
            continueWatching = res.continueWatching
        }
        isLoading = false
    }
}

// MARK: - Detail Sheets
struct MovieDetailSheet: View {
    let movie: MovieItem
    let onPlay: () -> Void
    let onChanged: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 14) {
                    AuthAsyncImage(pathOrURL: movie.posterUrl)
                        .frame(width: 105, height: 155)
                        .clipShape(RoundedRectangle(cornerRadius: 14))

                    VStack(alignment: .leading, spacing: 6) {
                        Text(movie.title ?? movie.cleanTitle ?? movie.filename)
                            .font(.title3.weight(.bold))
                        Text("\(movie.releaseYear.map(String.init) ?? "Movie") \(movie.runtime ?? 0 > 0 ? "• \(movie.runtime!)m" : "")")
                            .font(.caption)
                            .foregroundStyle(.secondary)

                        if let genres = movie.genres, !genres.isEmpty {
                            Text(genres.joined(separator: " • "))
                                .font(.caption2)
                                .foregroundStyle(.indigo)
                        }
                    }
                }

                Text(movie.overview?.isEmpty == false ? movie.overview! : "Stored locally on your Windows PC.")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                Button(action: onPlay) {
                    HStack {
                        Image(systemName: "play.fill")
                        Text((movie.watchProgress ?? 0) > 10 && movie.watchCompleted != true ? "Resume (\(formatWatchTime(movie.watchProgress ?? 0)))" : "Watch Now")
                    }
                    .font(.subheadline.weight(.bold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(Color.indigo)
                    .foregroundStyle(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }

                HStack(spacing: 8) {
                    ForEach(["movie", "series", "anime"], id: \.self) { kind in
                        Button(kind.capitalized) {
                            Task {
                                try? await APIClient.shared.setMovieKind(movieId: movie.id, kind: kind)
                                onChanged()
                            }
                        }
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(movie.mediaKind == kind ? Color.indigo.opacity(0.25) : Color.white.opacity(0.07))
                        .foregroundStyle(movie.mediaKind == kind ? .indigo : .secondary)
                        .clipShape(Capsule())
                    }
                    Spacer()
                    Button("Exclude", role: .destructive) {
                        Task {
                            try? await APIClient.shared.excludeMovieFolder(movieId: movie.id)
                            onChanged()
                        }
                    }
                    .font(.caption2.weight(.bold))
                }
            }
            .padding(20)
        }
        .background(Color(white: 0.07).ignoresSafeArea())
        .presentationDetents([.medium, .large])
    }
}

struct SeriesDetailSheet: View {
    let series: SeriesGroup
    let onPlayEpisode: (EpisodeItem, String) -> Void
    let onChanged: () -> Void

    @State private var activeSeason: String = "1"

    private var sortedSeasons: [String] {
        series.seasons.keys.sorted { (Int($0) ?? 999) < (Int($1) ?? 999) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 14) {
                AuthAsyncImage(pathOrURL: series.posterUrl)
                    .frame(width: 90, height: 135)
                    .clipShape(RoundedRectangle(cornerRadius: 14))

                VStack(alignment: .leading, spacing: 6) {
                    Text(series.seriesTitle)
                        .font(.title3.weight(.bold))
                    Text("\(series.seasonCount) Season(s) • \(series.episodeCount) Episodes")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if let ov = series.overview, !ov.isEmpty {
                        Text(ov)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(3)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(sortedSeasons, id: \.self) { sKey in
                        Button("Season \(sKey)") {
                            activeSeason = sKey
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(activeSeason == sKey ? Color.indigo : Color.white.opacity(0.08))
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, 20)
            }

            List {
                ForEach(series.seasons[activeSeason] ?? []) { ep in
                    Button {
                        onPlayEpisode(ep, activeSeason)
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("E\(ep.episodeNumber ?? 1) • \(ep.episodeTitle ?? ep.filename)")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.white)
                                if (ep.watchProgress ?? 0) > 10 && ep.watchCompleted != true {
                                    Text("Resume at \(formatWatchTime(ep.watchProgress ?? 0))")
                                        .font(.caption2)
                                        .foregroundStyle(.indigo)
                                }
                            }
                            Spacer()
                            Image(systemName: "play.circle.fill")
                                .font(.title2)
                                .foregroundStyle(.indigo)
                        }
                    }
                    .listRowBackground(Color.white.opacity(0.04))
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
        .background(Color(white: 0.07).ignoresSafeArea())
        .presentationDetents([.large])
        .onAppear {
            if let first = sortedSeasons.first {
                activeSeason = first
            }
        }
    }
}

// MARK: - Full-Screen Video Player
struct WatchPlayerView: View {
    let item: ActivePlaybackItem
    let onSwitchEpisode: (ActivePlaybackItem) -> Void
    let onDismissed: () -> Void

    @State private var player: AVPlayer? = nil
    @State private var transcode = false
    @State private var timeObserver: Any? = nil
    @State private var currentSec: Double = 0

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

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if let player = player {
                VideoPlayer(player: player)
                    .ignoresSafeArea()
            } else {
                ProgressView("Loading stream...")
                    .tint(.white)
            }

            VStack {
                HStack(spacing: 10) {
                    Button {
                        Task {
                            await saveProgress()
                            cleanupPlayer()
                            onDismissed()
                        }
                    } label: {
                        Image(systemName: "xmark")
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

                    Button(transcode ? "Transcode: ON" : "Direct") {
                        transcode.toggle()
                        Task { await setupPlayer(startAt: currentSec) }
                    }
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(transcode ? Color.indigo : Color.white.opacity(0.15))
                    .foregroundStyle(.white)
                    .clipShape(Capsule())

                    if let (nextEp, nextS) = nextEpisode {
                        Button {
                            Task {
                                await saveProgress(completed: true)
                                cleanupPlayer()
                                onSwitchEpisode(
                                    ActivePlaybackItem(
                                        id: nextEp.id,
                                        title: "\(item.seriesContext?.seriesTitle ?? "") — S\(nextS)E\(nextEp.episodeNumber ?? 1)",
                                        streamUrl: nextEp.streamUrl ?? "/api/movies/\(nextEp.id)/stream",
                                        resumeAt: nextEp.watchProgress ?? 0,
                                        fileHint: nextEp.filename,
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
                            .background(Color.indigo)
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
        .task(id: item.id) {
            let needsTx = ["mkv", "avi", "wmv", "flv", "ts", "mts"].contains {
                item.fileHint.lowercased().hasSuffix(".\($0)")
            }
            transcode = needsTx
            await setupPlayer(startAt: item.resumeAt)
        }
        .onDisappear {
            cleanupPlayer()
        }
    }

    private func setupPlayer(startAt: Double) async {
        cleanupPlayer()
        let path = transcode ? "\(item.streamUrl)?transcode=1&t=\(Int(startAt))" : item.streamUrl
        guard let url = await APIClient.shared.authenticatedURL(for: path) else { return }
        let headers = await APIClient.shared.authHeaders(contentType: nil)
        let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
        let playerItem = AVPlayerItem(asset: asset)
        let avPlayer = AVPlayer(playerItem: playerItem)
        self.player = avPlayer

        if !transcode && startAt > 5 {
            await avPlayer.seek(to: CMTime(seconds: startAt, preferredTimescale: 1))
        }

        let interval = CMTime(seconds: 5, preferredTimescale: 1)
        timeObserver = avPlayer.addPeriodicTimeObserver(forInterval: interval, queue: .main) { time in
            let sec = time.seconds + (transcode ? startAt : 0)
            self.currentSec = sec
            let dur = avPlayer.currentItem?.duration.seconds ?? 0
            Task {
                try? await APIClient.shared.saveMovieProgress(movieId: item.id, progress: sec, duration: dur.isFinite ? dur : 0)
            }
        }

        avPlayer.play()
    }

    private func saveProgress(completed: Bool? = nil) async {
        let dur = player?.currentItem?.duration.seconds ?? 0
        try? await APIClient.shared.saveMovieProgress(
            movieId: item.id,
            progress: currentSec,
            duration: dur.isFinite ? dur : 0,
            completed: completed
        )
    }

    private func cleanupPlayer() {
        if let obs = timeObserver, let p = player {
            p.removeTimeObserver(obs)
        }
        timeObserver = nil
        player?.pause()
        player = nil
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