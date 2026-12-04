import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Film,
  Tv,
  Radar,
  RefreshCw,
  Star,
  Clock,
  Play,
  X,
  Search,
  Sparkles,
  Layers,
  ShieldOff,
  SkipForward,
  Subtitles,
  Clapperboard,
} from "lucide-react";
import { api } from "../api";

function formatTime(sec) {
  if (!sec || sec <= 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function MoviesView({ onToast, refreshTick }) {
  const [subTab, setSubTab] = useState("movies"); // 'movies' | 'series' | 'anime'
  const [movies, setMovies] = useState([]);
  const [seriesList, setSeriesList] = useState([]);
  const [animeList, setAnimeList] = useState([]);
  const [continueWatching, setContinueWatching] = useState([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);

  const [activeMovie, setActiveMovie] = useState(null);
  const [activeSeries, setActiveSeries] = useState(null);
  const [activeSeason, setActiveSeason] = useState("1");

  // Player state
  const [playerState, setPlayerState] = useState(null);
  const [transcode, setTranscode] = useState(false);
  const [transcodeStart, setTranscodeStart] = useState(0);
  const [autoNext, setAutoNext] = useState(true);
  const videoRef = useRef(null);
  const lastSavedRef = useRef(0);

  const loadMovies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMovies(query);
      setMovies(res.movies || []);
      setSeriesList(res.series || []);
      setAnimeList(res.anime || []);
      setContinueWatching(res.continue_watching || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [query, onToast]);

  useEffect(() => {
    loadMovies();
  }, [loadMovies, refreshTick]);

  const persistProgress = useCallback(
    async (completed = null) => {
      if (!playerState?.id || !videoRef.current) return;
      const v = videoRef.current;
      const current = (transcode ? transcodeStart : 0) + (v.currentTime || 0);
      const dur = v.duration && isFinite(v.duration) ? v.duration : 0;
      if (current <= 1 && !completed) return;
      try {
        await api.saveMovieProgress(playerState.id, current, dur, completed);
      } catch {
        // ignore
      }
    },
    [playerState, transcode, transcodeStart]
  );

  const closePlayer = useCallback(async () => {
    await persistProgress(null);
    setPlayerState(null);
    loadMovies();
  }, [persistProgress, loadMovies]);

  // Close modals on Escape key
  useEffect(() => {
    if (!playerState && !activeMovie && !activeSeries) return;
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (playerState) closePlayer();
        else if (activeMovie) setActiveMovie(null);
        else if (activeSeries) setActiveSeries(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playerState, activeMovie, activeSeries, closePlayer]);

  const handleScourPc = async () => {
    try {
      await api.scourMovies(null);
      onToast?.("Scouring PC drives for Movies, Series & Anime...", "info");
      setTimeout(loadMovies, 4000);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleFetchPosters = async () => {
    try {
      await api.refreshTmdb();
      onToast?.("Grouping Series/Anime & fetching online posters...", "info");
      setTimeout(loadMovies, 3500);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleExcludeFolder = async (movieId, label) => {
    try {
      const res = await api.excludeMovieFolder(movieId);
      setActiveMovie(null);
      setActiveSeries(null);
      onToast?.(`Excluded folder "${label}" (${res.purged_movies} removed)`, "success");
      loadMovies();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleChangeKind = async (movieId, newKind) => {
    try {
      await api.setMovieKind(movieId, newKind);
      setActiveMovie(null);
      setActiveSeries(null);
      onToast?.(`Moved to ${newKind.toUpperCase()}`, "success");
      loadMovies();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const openSeries = (s) => {
    const seasonKeys = Object.keys(s.seasons || {});
    setActiveSeries(s);
    setActiveSeason(seasonKeys[0] || "1");
  };

  const findNextEpisode = (seriesObj, seasonKey, currentEpId) => {
    if (!seriesObj?.seasons) return null;
    const seasonKeys = Object.keys(seriesObj.seasons).sort((a, b) => Number(a) - Number(b));
    const currentEps = seriesObj.seasons[seasonKey] || [];
    const idx = currentEps.findIndex((e) => e.id === currentEpId);
    if (idx !== -1 && idx + 1 < currentEps.length) {
      return { ep: currentEps[idx + 1], seasonKey };
    }
    const sIdx = seasonKeys.indexOf(seasonKey);
    if (sIdx !== -1 && sIdx + 1 < seasonKeys.length) {
      const nextSeasonKey = seasonKeys[sIdx + 1];
      const nextEps = seriesObj.seasons[nextSeasonKey] || [];
      if (nextEps.length > 0) return { ep: nextEps[0], seasonKey: nextSeasonKey };
    }
    return null;
  };

  const startPlayback = ({ id, title, streamUrl, subtitleUrl, hasSubtitles, resumeAt = 0, seriesContext = null }) => {
    lastSavedRef.current = 0;
    setTranscode(false);
    setTranscodeStart(0);
    setPlayerState({
      id,
      title,
      streamUrl,
      subtitleUrl,
      hasSubtitles,
      resumeAt: resumeAt > 10 ? resumeAt : 0,
      seriesContext,
    });
  };

  const playNextEpisode = async () => {
    if (!playerState?.seriesContext) return;
    await persistProgress(true);
    const { seriesObj, seasonKey } = playerState.seriesContext;
    const next = findNextEpisode(seriesObj, seasonKey, playerState.id);
    if (!next) {
      setPlayerState(null);
      loadMovies();
      return;
    }
    const { ep, seasonKey: nextS } = next;
    setActiveSeason(nextS);
    startPlayback({
      id: ep.id,
      title: `${seriesObj.series_title} — S${nextS}E${ep.episode_number ?? ""}: ${ep.episode_title}`,
      streamUrl: ep.stream_url,
      subtitleUrl: ep.subtitle_url,
      hasSubtitles: ep.has_subtitles,
      resumeAt: ep.watch_progress || 0,
      seriesContext: { seriesObj, seasonKey: nextS },
    });
  };

  const handleVideoTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !playerState?.id) return;
    const now = Date.now();
    if (now - lastSavedRef.current > 5000) {
      lastSavedRef.current = now;
      const current = (transcode ? transcodeStart : 0) + (v.currentTime || 0);
      const dur = v.duration && isFinite(v.duration) ? v.duration : 0;
      api.saveMovieProgress(playerState.id, current, dur, null).catch(() => {});
    }
  };

  const handleToggleTranscode = () => {
    const v = videoRef.current;
    if (!transcode) {
      const cur = v ? Math.floor(v.currentTime || 0) : 0;
      setTranscodeStart(cur);
      setTranscode(true);
    } else {
      setTranscode(false);
    }
  };

  const activeShowsList = subTab === "anime" ? animeList : seriesList;
  const nextEpInfo =
    playerState?.seriesContext &&
    findNextEpisode(
      playerState.seriesContext.seriesObj,
      playerState.seriesContext.seasonKey,
      playerState.id
    );

  return (
    <div className="space-y-6">
      {/* Header Controls + Movies / TV Series / Anime Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-slate-800/70 p-1 rounded-xl">
            <button
              onClick={() => setSubTab("movies")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "movies"
                  ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              <Film className="w-3.5 h-3.5" /> Movies ({movies.length})
            </button>
            <button
              onClick={() => setSubTab("series")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "series"
                  ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              <Tv className="w-3.5 h-3.5" /> TV Series ({seriesList.length})
            </button>
            <button
              onClick={() => setSubTab("anime")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "anime"
                  ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              <Clapperboard className="w-3.5 h-3.5" /> Anime ({animeList.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${subTab}...`}
              className="w-full pl-10 pr-4 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleFetchPosters}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-indigo-500 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5 text-indigo-500" />
            Fetch Posters &amp; Group
          </button>
          <button
            onClick={handleScourPc}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-glow transition-all"
          >
            <Radar className="w-3.5 h-3.5" />
            Scour PC
          </button>
        </div>
      </div>

      {/* Continue Watching Shelf */}
      {continueWatching.length > 0 && !query && (
        <div className="glass-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-indigo-500 fill-current" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Continue Watching
            </h3>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {continueWatching.map((cw) => {
              const pct = cw.duration > 0 ? Math.min(98, Math.round((cw.watch_progress / cw.duration) * 100)) : 25;
              return (
                <div
                  key={cw.id}
                  onClick={() =>
                    startPlayback({
                      id: cw.id,
                      title: cw.episode_label ? `${cw.title} — ${cw.episode_label}` : cw.title,
                      streamUrl: cw.stream_url,
                      subtitleUrl: cw.subtitle_url,
                      hasSubtitles: cw.has_subtitles,
                      resumeAt: cw.watch_progress,
                    })
                  }
                  className="shrink-0 w-44 rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 hover:border-indigo-500 cursor-pointer group"
                >
                  <div className="relative aspect-video bg-slate-950">
                    {cw.poster_url ? (
                      <img src={cw.poster_url} alt={cw.title} className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Film className="w-6 h-6 text-indigo-400" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                      <div className="w-9 h-9 rounded-full bg-indigo-600/90 text-white flex items-center justify-center">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-slate-800">
                      <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="p-2.5">
                    <p className="text-xs font-semibold text-white truncate">{cw.title}</p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {cw.episode_label ? `${cw.episode_label} • ` : ""}
                      Resume at {formatTime(cw.watch_progress)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Content Grid */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] rounded-2xl bg-slate-200 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : subTab === "movies" ? (
        movies.length === 0 ? (
          <div className="glass-card p-12 text-center">
            <Film className="w-10 h-10 text-indigo-500 mx-auto mb-3" />
            <h3 className="text-base font-semibold">No movies found yet</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              Click <strong>Scour PC</strong> to scan your drives, or click <strong>Fetch Posters &amp; Group</strong> if you already scanned earlier.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {movies.map((mv) => (
              <div
                key={mv.id}
                onClick={() => setActiveMovie(mv)}
                className="group glass-card overflow-hidden cursor-pointer hover:-translate-y-1 hover:border-indigo-500/60"
              >
                <div className="relative aspect-[2/3] bg-slate-900 overflow-hidden">
                  {mv.poster_url ? (
                    <img
                      src={mv.poster_url}
                      alt={mv.title || mv.clean_title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-slate-800 to-slate-950">
                      <Film className="w-9 h-9 text-indigo-400 mb-2" />
                      <span className="text-xs font-medium text-slate-200 line-clamp-3">
                        {mv.title || mv.clean_title}
                      </span>
                    </div>
                  )}

                  {mv.rating > 0 && (
                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-amber-400 text-[11px] font-semibold">
                      <Star className="w-3 h-3 fill-current" />
                      {mv.rating}
                    </div>
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleExcludeFolder(mv.id, mv.title || mv.clean_title);
                    }}
                    title="Exclude this folder from Watch & Photos"
                    className="absolute top-2.5 left-2.5 p-1.5 rounded-lg bg-black/70 hover:bg-rose-600 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <ShieldOff className="w-3.5 h-3.5" />
                  </button>

                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                    <div className="w-11 h-11 rounded-full bg-indigo-600/90 text-white flex items-center justify-center shadow-lg">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  </div>
                </div>

                <div className="p-3">
                  <h4 className="text-xs font-semibold truncate">{mv.title || mv.clean_title}</h4>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    <span>{mv.release_year || "Movie"}</span>
                    {mv.runtime > 0 && (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {mv.runtime}m
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeShowsList.length === 0 ? (
        <div className="glass-card p-12 text-center">
          <Tv className="w-10 h-10 text-indigo-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold">
            No {subTab === "anime" ? "Anime" : "TV Series"} grouped yet
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Click <strong>Fetch Posters &amp; Group</strong> to automatically organize episodes into Seasons &amp; Episodes with online posters.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {activeShowsList.map((s) => (
            <div
              key={s.series_title}
              onClick={() => openSeries(s)}
              className="group glass-card overflow-hidden cursor-pointer hover:-translate-y-1 hover:border-indigo-500/60"
            >
              <div className="relative aspect-[2/3] bg-slate-900 overflow-hidden">
                {s.poster_url ? (
                  <img
                    src={s.poster_url}
                    alt={s.series_title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-indigo-950 to-slate-950">
                    <Tv className="w-9 h-9 text-cyan-400 mb-2" />
                    <span className="text-xs font-semibold text-slate-200 line-clamp-3">
                      {s.series_title}
                    </span>
                  </div>
                )}

                {s.rating > 0 && (
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-amber-400 text-[11px] font-semibold">
                    <Star className="w-3 h-3 fill-current" />
                    {s.rating}
                  </div>
                )}

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleExcludeFolder(s.primary_id, s.series_title);
                  }}
                  title="Exclude this folder from Watch & Photos"
                  className="absolute top-2.5 left-2.5 p-1.5 rounded-lg bg-black/70 hover:bg-rose-600 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                </button>

                <div className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-white text-[10px] font-semibold flex items-center gap-1">
                  <Layers className="w-3 h-3 text-cyan-400" />
                  {s.season_count}S • {s.episode_count} Ep
                </div>
              </div>

              <div className="p-3">
                <h4 className="text-xs font-semibold truncate">{s.series_title}</h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {s.release_year || (subTab === "anime" ? "Anime" : "Series")} • {s.episode_count} episodes
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TV Series / Anime Season & Episode Browser Modal */}
      {activeSeries && (
        <div
          onClick={() => setActiveSeries(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0f1624] border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl my-auto relative"
          >
            {/* Pinned Close Button */}
            <div className="sticky top-3 z-30 flex justify-end pr-3 pt-3 -mb-12 pointer-events-none">
              <button
                onClick={() => setActiveSeries(null)}
                className="pointer-events-auto p-2.5 rounded-full bg-black/75 hover:bg-rose-600 text-white shadow-lg border border-white/15 transition-colors"
                title="Close (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative h-56 sm:h-72 bg-slate-900">
              {activeSeries.backdrop_url && (
                <img
                  src={activeSeries.backdrop_url}
                  alt={activeSeries.series_title}
                  className="w-full h-full object-cover opacity-55"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-white dark:from-[#0f1624] via-transparent to-black/40" />
            </div>

            <div className="px-6 pb-6 -mt-16 relative space-y-5">
              <div className="flex flex-col sm:flex-row gap-5">
                {activeSeries.poster_url && (
                  <img
                    src={activeSeries.poster_url}
                    alt={activeSeries.series_title}
                    className="w-32 rounded-2xl shadow-xl border border-white/10 shrink-0 self-start"
                  />
                )}
                <div className="space-y-2.5 pt-2 sm:pt-10 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-2xl font-bold">{activeSeries.series_title}</h2>
                    {activeSeries.rating > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-xs font-semibold">
                        <Star className="w-3.5 h-3.5 fill-current" /> {activeSeries.rating}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeSeries.genres?.map((g) => (
                      <span key={g} className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-medium">
                        {g}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-3">
                    {activeSeries.overview || "Stored locally on your PC."}
                  </p>

                  {/* Category Override + 1-Click Exclude Folder */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">Move to:</span>
                    {["movie", "series", "anime"].map((kind) => (
                      <button
                        key={kind}
                        onClick={() => handleChangeKind(activeSeries.primary_id, kind)}
                        disabled={activeSeries.media_kind === kind}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize border ${
                          activeSeries.media_kind === kind
                            ? "border-indigo-500 bg-indigo-500/15 text-indigo-400"
                            : "border-slate-300 dark:border-slate-700 hover:border-indigo-500"
                        }`}
                      >
                        {kind}
                      </button>
                    ))}
                    <button
                      onClick={() => handleExcludeFolder(activeSeries.primary_id, activeSeries.series_title)}
                      className="ml-auto flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-600/15 hover:bg-rose-600 text-rose-400 hover:text-white border border-rose-500/30 text-[11px] font-semibold transition-colors"
                    >
                      <ShieldOff className="w-3.5 h-3.5" /> Exclude Folder
                    </button>
                  </div>
                </div>
              </div>

              {/* Season Tabs */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
                {Object.keys(activeSeries.seasons || {}).map((sNum) => (
                  <button
                    key={sNum}
                    onClick={() => setActiveSeason(sNum)}
                    className={`shrink-0 px-4 py-2 rounded-t-xl text-xs font-semibold border-b-2 transition-all ${
                      activeSeason === sNum
                        ? "border-indigo-500 text-indigo-500 bg-indigo-500/10"
                        : "border-transparent text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    Season {sNum} ({activeSeries.seasons[sNum].length})
                  </button>
                ))}
              </div>

              {/* Episode List */}
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 pr-1">
                {(activeSeries.seasons?.[activeSeason] || []).map((ep, idx) => (
                  <div
                    key={ep.id}
                    onClick={() =>
                      startPlayback({
                        id: ep.id,
                        title: `${activeSeries.series_title} — S${activeSeason}E${ep.episode_number ?? idx + 1}: ${ep.episode_title}`,
                        streamUrl: ep.stream_url,
                        subtitleUrl: ep.subtitle_url,
                        hasSubtitles: ep.has_subtitles,
                        resumeAt: ep.watch_progress || 0,
                        seriesContext: { seriesObj: activeSeries, seasonKey: activeSeason },
                      })
                    }
                    className="py-3 px-3 rounded-xl hover:bg-indigo-500/10 cursor-pointer flex items-center justify-between gap-4 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-indigo-600/15 text-indigo-400 font-bold text-xs flex items-center justify-center shrink-0">
                        E{String(ep.episode_number ?? idx + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-semibold truncate">{ep.episode_title}</p>
                          {ep.has_subtitles && (
                            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-semibold">
                              SUB
                            </span>
                          )}
                          {ep.watch_progress > 10 && !ep.watch_completed && (
                            <span className="text-[10px] text-indigo-400 font-medium">
                              • {formatTime(ep.watch_progress)}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">{ep.filename}</p>
                      </div>
                    </div>
                    <button className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0">
                      <Play className="w-3.5 h-3.5 fill-current" />
                      {ep.watch_progress > 10 && !ep.watch_completed ? "Resume" : "Play"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Movie Detail Modal */}
      {activeMovie && (
        <div
          onClick={() => setActiveMovie(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0f1624] border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl my-auto relative"
          >
            {/* Pinned Close Button */}
            <div className="sticky top-3 z-30 flex justify-end pr-3 pt-3 -mb-12 pointer-events-none">
              <button
                onClick={() => setActiveMovie(null)}
                className="pointer-events-auto p-2.5 rounded-full bg-black/75 hover:bg-rose-600 text-white shadow-lg border border-white/15 transition-colors"
                title="Close (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative h-64 sm:h-80 bg-slate-900">
              {activeMovie.backdrop_url && (
                <img
                  src={activeMovie.backdrop_url}
                  alt={activeMovie.title}
                  className="w-full h-full object-cover opacity-65"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-white dark:from-[#0f1624] via-transparent to-black/40" />
            </div>

            <div className="px-6 pb-6 -mt-20 relative flex flex-col sm:flex-row gap-6">
              {activeMovie.poster_url && (
                <img
                  src={activeMovie.poster_url}
                  alt={activeMovie.title}
                  className="w-36 rounded-2xl shadow-xl border border-white/10 shrink-0 self-start"
                />
              )}
              <div className="flex-1 space-y-3 pt-2 sm:pt-12">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-2xl font-bold">{activeMovie.title || activeMovie.clean_title}</h2>
                  {activeMovie.release_year && (
                    <span className="text-sm text-slate-500">({activeMovie.release_year})</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeMovie.rating > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-500 text-xs font-semibold">
                      <Star className="w-3.5 h-3.5 fill-current" /> {activeMovie.rating}
                    </span>
                  )}
                  {activeMovie.has_subtitles && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-400 text-xs font-semibold">
                      <Subtitles className="w-3.5 h-3.5" /> Subtitles Ready
                    </span>
                  )}
                  {activeMovie.genres?.map((g) => (
                    <span key={g} className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-medium">
                      {g}
                    </span>
                  ))}
                </div>

                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {activeMovie.overview || "Stored locally on your Windows PC."}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    onClick={() =>
                      startPlayback({
                        id: activeMovie.id,
                        title: activeMovie.title || activeMovie.clean_title,
                        streamUrl: activeMovie.stream_url,
                        subtitleUrl: activeMovie.subtitle_url,
                        hasSubtitles: activeMovie.has_subtitles,
                        resumeAt: activeMovie.watch_progress || 0,
                      })
                    }
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-glow"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {activeMovie.watch_progress > 10 && !activeMovie.watch_completed
                      ? `Resume (${formatTime(activeMovie.watch_progress)})`
                      : "Watch Now"}
                  </button>

                  <button
                    onClick={() => handleExcludeFolder(activeMovie.id, activeMovie.title || activeMovie.clean_title)}
                    className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-600/15 hover:bg-rose-600 text-rose-400 hover:text-white border border-rose-500/30 text-xs font-semibold transition-colors"
                  >
                    <ShieldOff className="w-4 h-4" /> Exclude Folder
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">Move to:</span>
                  {["movie", "series", "anime"].map((kind) => (
                    <button
                      key={kind}
                      onClick={() => handleChangeKind(activeMovie.id, kind)}
                      disabled={activeMovie.media_kind === kind}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize border ${
                        activeMovie.media_kind === kind
                          ? "border-indigo-500 bg-indigo-500/15 text-indigo-400"
                          : "border-slate-300 dark:border-slate-700 hover:border-indigo-500"
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                  <span className="text-[11px] text-slate-500 break-all ml-auto">{activeMovie.current_path}</span>
                </div>

                {activeMovie.cast?.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> Top Cast
                    </p>
                    <div className="flex gap-3 overflow-x-auto pb-1">
                      {activeMovie.cast.map((actor, i) => (
                        <div key={i} className="shrink-0 w-20 text-center">
                          {actor.profile ? (
                            <img
                              src={actor.profile}
                              alt={actor.name}
                              className="w-12 h-12 rounded-full object-cover mx-auto mb-1"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-slate-800 mx-auto mb-1" />
                          )}
                          <p className="text-[10px] font-medium truncate">{actor.name}</p>
                          <p className="text-[9px] text-slate-500 truncate">{actor.character}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Universal Video Player Overlay (Movies, TV Series & Anime) */}
      {playerState && (
        <div className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-5xl rounded-2xl overflow-hidden border border-slate-800 bg-black">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-950 text-white">
              <span className="text-xs font-medium truncate flex-1">{playerState.title}</span>
              <div className="flex items-center gap-2">
                {nextEpInfo && (
                  <>
                    <button
                      onClick={() => setAutoNext((v) => !v)}
                      className={`text-[11px] px-2.5 py-1 rounded-lg border ${
                        autoNext
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-slate-700 text-slate-400"
                      }`}
                    >
                      Auto-Next: {autoNext ? "ON" : "OFF"}
                    </button>
                    <button
                      onClick={playNextEpisode}
                      className="text-[11px] px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1"
                    >
                      <SkipForward className="w-3.5 h-3.5" /> Next Ep
                    </button>
                  </>
                )}
                <button
                  onClick={handleToggleTranscode}
                  className={`text-[11px] px-2.5 py-1 rounded-lg border ${
                    transcode
                      ? "border-indigo-500 bg-indigo-600/30 text-indigo-200"
                      : "border-slate-700 text-slate-300"
                  }`}
                >
                  {transcode ? "Compatibility Transcode: ON" : "Direct Stream"}
                </button>
                <button onClick={closePlayer} className="text-slate-300 hover:text-white p-1">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <video
              ref={videoRef}
              key={`${playerState.id}-${transcode}-${transcodeStart}`}
              src={
                transcode
                  ? `${playerState.streamUrl}?transcode=1&t=${transcodeStart}`
                  : playerState.streamUrl
              }
              controls
              autoPlay
              onLoadedMetadata={() => {
                if (!transcode && playerState.resumeAt > 10 && videoRef.current) {
                  videoRef.current.currentTime = playerState.resumeAt;
                }
              }}
              onTimeUpdate={handleVideoTimeUpdate}
              onPause={() => persistProgress(null)}
              onEnded={() => {
                persistProgress(true);
                if (autoNext && nextEpInfo) {
                  playNextEpisode();
                }
              }}
              className="w-full max-h-[78vh] bg-black"
            >
              {playerState.hasSubtitles && playerState.subtitleUrl && (
                <track
                  kind="subtitles"
                  src={playerState.subtitleUrl}
                  srcLang="en"
                  label="Subtitles"
                  default
                />
              )}
            </video>
          </div>
        </div>
      )}
    </div>
  );
}