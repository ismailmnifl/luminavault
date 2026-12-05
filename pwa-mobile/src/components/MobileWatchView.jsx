import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Film,
  Tv,
  Clapperboard,
  Play,
  Star,
  Search,
  X,
  Layers,
  ShieldOff,
  SkipForward,
  Subtitles,
} from "lucide-react";
import { mobileApi, withAuthUrl } from "../mobileApi";

function formatTime(sec) {
  if (!sec || sec <= 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function needsAutoTranscode(filenameOrPath = "") {
  return /\.(mkv|avi|wmv|flv|ts|mts)$/i.test(filenameOrPath);
}

export default function MobileWatchView({ pcOnline, onToast }) {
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

  const [playerState, setPlayerState] = useState(null);
  const [transcode, setTranscode] = useState(false);
  const [transcodeStart, setTranscodeStart] = useState(0);
  const [autoNext, setAutoNext] = useState(true);
  const videoRef = useRef(null);
  const lastSavedRef = useRef(0);

  const loadMovies = useCallback(async () => {
    if (!pcOnline) return;
    setLoading(true);
    try {
      const res = await mobileApi.listMovies(query);
      setMovies(res.movies || []);
      setSeriesList(res.series || []);
      setAnimeList(res.anime || []);
      setContinueWatching(res.continue_watching || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [pcOnline, query, onToast]);

  useEffect(() => {
    loadMovies();
  }, [loadMovies]);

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

  const startPlayback = ({
    id,
    title,
    streamUrl,
    subtitleUrl,
    hasSubtitles,
    resumeAt = 0,
    seriesContext = null,
    fileHint = "",
  }) => {
    lastSavedRef.current = 0;
    const autoTx = needsAutoTranscode(fileHint);
    const startSec = resumeAt > 10 ? resumeAt : 0;
    setTranscode(autoTx);
    setTranscodeStart(autoTx ? Math.floor(startSec) : 0);
    setPlayerState({
      id,
      title,
      streamUrl,
      subtitleUrl,
      hasSubtitles,
      resumeAt: startSec,
      seriesContext,
    });
  };

  const persistProgress = async (completed = null) => {
    if (!playerState?.id || !videoRef.current) return;
    const v = videoRef.current;
    const current = (transcode ? transcodeStart : 0) + (v.currentTime || 0);
    const dur = v.duration && isFinite(v.duration) ? v.duration : 0;
    if (current <= 1 && !completed) return;
    try {
      await mobileApi.saveMovieProgress(playerState.id, current, dur, completed);
    } catch {
      // ignore
    }
  };

  const closePlayer = async () => {
    await persistProgress(null);
    setPlayerState(null);
    loadMovies();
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
      fileHint: ep.filename || ep.current_path || "",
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
      mobileApi.saveMovieProgress(playerState.id, current, dur, null).catch(() => {});
    }
  };

  const handleExclude = async (movieId, label) => {
    try {
      await mobileApi.excludeMovieFolder(movieId);
      setActiveMovie(null);
      setActiveSeries(null);
      onToast?.(`Excluded "${label}"`, "success");
      loadMovies();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleMoveKind = async (movieId, kind) => {
    try {
      await mobileApi.setMovieKind(movieId, kind);
      setActiveMovie(null);
      setActiveSeries(null);
      onToast?.(`Moved to ${kind.toUpperCase()}`, "success");
      loadMovies();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  if (!pcOnline) {
    return (
      <div className="ios-card p-8 text-center text-xs text-slate-400">
        Connect Tailscale &amp; wake your PC to stream Movies, TV Series &amp; Anime.
      </div>
    );
  }

  const activeShows = subTab === "anime" ? animeList : seriesList;
  const nextEpInfo =
    playerState?.seriesContext &&
    findNextEpisode(
      playerState.seriesContext.seriesObj,
      playerState.seriesContext.seasonKey,
      playerState.id
    );

  return (
    <div className="space-y-4">
      {/* Sub-tabs: Movies / Series / Anime */}
      <div className="grid grid-cols-3 gap-1.5 bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-1.5 rounded-2xl">
        {[
          { id: "movies", label: `Movies (${movies.length})`, icon: Film },
          { id: "series", label: `Series (${seriesList.length})`, icon: Tv },
          { id: "anime", label: `Anime (${animeList.length})`, icon: Clapperboard },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setSubTab(id)}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-[11px] transition-all ${
              subTab === id ? "primary-pill-active" : "text-slate-500 dark:text-slate-400 font-medium"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${subTab}...`}
          className="w-full pl-10 pr-8 py-2.5 rounded-2xl text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 outline-none focus:border-indigo-500"
        />
        {query && (
          <button
            onClick={() => setQuery("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Continue Watching */}
      {continueWatching.length > 0 && !query && (
        <div className="space-y-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400 px-1">
            Continue Watching
          </p>
          <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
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
                      fileHint: cw.current_path || "",
                    })
                  }
                  className="shrink-0 w-44 ios-card overflow-hidden cursor-pointer"
                >
                  <div className="relative aspect-video bg-slate-950">
                    {cw.poster_url ? (
                      <img src={withAuthUrl(cw.poster_url)} alt={cw.title} className="w-full h-full object-cover opacity-85" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Film className="w-5 h-5 text-indigo-400" />
                      </div>
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                      <div className="w-9 h-9 rounded-full primary-btn flex items-center justify-center">
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </div>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-slate-800">
                      <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="p-2.5">
                    <p className="text-[11px] font-semibold truncate">{cw.title}</p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {cw.episode_label ? `${cw.episode_label} • ` : ""}
                      {formatTime(cw.watch_progress)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Spacious 2-Column Grid */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] rounded-3xl bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      ) : subTab === "movies" ? (
        movies.length === 0 ? (
          <div className="ios-card p-8 text-center text-xs text-slate-400">
            No movies found. Run <strong>Scour PC</strong> on your Windows app first.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5">
            {movies.map((mv) => (
              <div
                key={mv.id}
                onClick={() => setActiveMovie(mv)}
                className="ios-card overflow-hidden cursor-pointer active:scale-[0.98] transition-transform"
              >
                <div className="relative aspect-[2/3] bg-slate-900">
                  {mv.poster_url ? (
                    <img src={withAuthUrl(mv.poster_url)} alt={mv.title || mv.clean_title} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center">
                      <Film className="w-8 h-8 text-indigo-400 mb-2" />
                      <span className="text-xs font-medium line-clamp-3">{mv.title || mv.clean_title}</span>
                    </div>
                  )}
                  {mv.rating > 0 && (
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/80 border border-slate-700 text-amber-400 text-[10px] font-semibold flex items-center gap-1">
                      <Star className="w-2.5 h-2.5 fill-current" /> {mv.rating}
                    </span>
                  )}
                </div>
                <div className="p-3">
                  <p className="text-xs font-semibold truncate">{mv.title || mv.clean_title}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {mv.release_year || "Movie"} {mv.runtime > 0 ? `• ${mv.runtime}m` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeShows.length === 0 ? (
        <div className="ios-card p-8 text-center text-xs text-slate-400">
          No {subTab === "anime" ? "Anime" : "TV Series"} grouped yet.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3.5">
          {activeShows.map((s) => (
            <div
              key={s.series_title}
              onClick={() => {
                setActiveSeries(s);
                setActiveSeason(Object.keys(s.seasons || {})[0] || "1");
              }}
              className="ios-card overflow-hidden cursor-pointer active:scale-[0.98] transition-transform"
            >
              <div className="relative aspect-[2/3] bg-slate-900">
                {s.poster_url ? (
                  <img src={withAuthUrl(s.poster_url)} alt={s.series_title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center">
                    <Tv className="w-8 h-8 text-cyan-400 mb-2" />
                    <span className="text-xs font-semibold line-clamp-3">{s.series_title}</span>
                  </div>
                )}
                <span className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/80 border border-slate-700 text-white text-[10px] font-semibold flex items-center gap-1">
                  <Layers className="w-2.5 h-2.5 text-cyan-400" /> {s.season_count}S • {s.episode_count} Ep
                </span>
              </div>
              <div className="p-3">
                <p className="text-xs font-semibold truncate">{s.series_title}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">{s.episode_count} episodes</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Movie Detail Sheet */}
      {activeMovie && (
        <div
          onClick={() => setActiveMovie(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ios-card w-full max-w-md max-h-[86vh] overflow-y-auto p-5 space-y-4 relative"
          >
            <div className="flex justify-end">
              <button onClick={() => setActiveMovie(null)} className="p-2 rounded-full bg-black/75 text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-4 -mt-2">
              {activeMovie.poster_url && (
                <img src={withAuthUrl(activeMovie.poster_url)} alt={activeMovie.title} className="w-24 rounded-2xl shrink-0" />
              )}
              <div className="space-y-1.5 pt-1">
                <h3 className="text-base font-bold leading-snug">{activeMovie.title || activeMovie.clean_title}</h3>
                <p className="text-[11px] text-slate-400">
                  {activeMovie.release_year || "Movie"} {activeMovie.runtime > 0 ? `• ${activeMovie.runtime}m` : ""}
                </p>
                {activeMovie.has_subtitles && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400 text-[10px] font-semibold">
                    <Subtitles className="w-3 h-3" /> Subtitles Ready
                  </span>
                )}
              </div>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{activeMovie.overview || "Stored on your Windows PC."}</p>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-slate-400 mr-1">Move to:</span>
              {["movie", "series", "anime"].map((kind) => (
                <button
                  key={kind}
                  onClick={() => handleMoveKind(activeMovie.id, kind)}
                  disabled={activeMovie.media_kind === kind}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold capitalize border ${
                    activeMovie.media_kind === kind
                      ? "border-indigo-500 bg-indigo-500/15 text-indigo-400"
                      : "border-slate-700 text-slate-400"
                  }`}
                >
                  {kind}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() =>
                  startPlayback({
                    id: activeMovie.id,
                    title: activeMovie.title || activeMovie.clean_title,
                    streamUrl: activeMovie.stream_url,
                    subtitleUrl: activeMovie.subtitle_url,
                    hasSubtitles: activeMovie.has_subtitles,
                    resumeAt: activeMovie.watch_progress || 0,
                    fileHint: activeMovie.filename || activeMovie.current_path || "",
                  })
                }
                className="flex-1 py-3 rounded-2xl primary-btn text-xs flex items-center justify-center gap-1.5"
              >
                <Play className="w-4 h-4 fill-current" />
                {activeMovie.watch_progress > 10 && !activeMovie.watch_completed
                  ? `Resume (${formatTime(activeMovie.watch_progress)})`
                  : "Watch Now"}
              </button>
              <button
                onClick={() => handleExclude(activeMovie.id, activeMovie.title || activeMovie.clean_title)}
                className="px-3.5 py-3 rounded-2xl bg-rose-600/15 text-rose-400 text-xs font-semibold flex items-center gap-1"
              >
                <ShieldOff className="w-4 h-4" /> Exclude
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Series / Anime Sheet */}
      {activeSeries && (
        <div
          onClick={() => setActiveSeries(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ios-card w-full max-w-md max-h-[86vh] overflow-y-auto p-5 space-y-4 relative"
          >
            <div className="flex justify-end">
              <button onClick={() => setActiveSeries(null)} className="p-2 rounded-full bg-black/75 text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-4 -mt-2">
              {activeSeries.poster_url && (
                <img src={withAuthUrl(activeSeries.poster_url)} alt={activeSeries.series_title} className="w-24 rounded-2xl shrink-0" />
              )}
              <div className="space-y-2 pt-1">
                <h3 className="text-base font-bold leading-snug">{activeSeries.series_title}</h3>
                <p className="text-[11px] text-slate-400">
                  {activeSeries.season_count} Season(s) • {activeSeries.episode_count} Episodes
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {["movie", "series", "anime"].map((kind) => (
                    <button
                      key={kind}
                      onClick={() => handleMoveKind(activeSeries.primary_id, kind)}
                      disabled={activeSeries.media_kind === kind}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold capitalize border ${
                        activeSeries.media_kind === kind
                          ? "border-indigo-500 bg-indigo-500/15 text-indigo-400"
                          : "border-slate-700 text-slate-400"
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => handleExclude(activeSeries.primary_id, activeSeries.series_title)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/15 text-rose-400 text-[10px] font-semibold"
                >
                  <ShieldOff className="w-3 h-3" /> Exclude Folder
                </button>
              </div>
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {Object.keys(activeSeries.seasons || {}).map((sNum) => (
                <button
                  key={sNum}
                  onClick={() => setActiveSeason(sNum)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-semibold ${
                    activeSeason === sNum
                      ? "primary-pill-active"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-400"
                  }`}
                >
                  Season {sNum}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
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
                      fileHint: ep.filename || ep.current_path || "",
                    })
                  }
                  className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">
                      E{String(ep.episode_number ?? idx + 1).padStart(2, "0")} • {ep.episode_title}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {ep.watch_progress > 10 && !ep.watch_completed ? `Resume ${formatTime(ep.watch_progress)}` : ep.filename}
                    </p>
                  </div>
                  <div className="w-8 h-8 rounded-full primary-btn flex items-center justify-center shrink-0">
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Video Player (Safe-Top Header Bar + Auto-Transcode Fallback) */}
      {playerState && (
        <div className="fixed inset-0 z-[60] bg-black flex flex-col justify-between pb-6">
          <div className="flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-2 shrink-0">
            <span className="text-xs font-medium text-white truncate flex-1">{playerState.title}</span>
            <button
              onClick={closePlayer}
              className="p-2.5 rounded-full bg-white/15 hover:bg-rose-600 text-white shrink-0"
              aria-label="Close Player"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 flex items-center justify-center px-3 min-h-0">
            <video
              ref={videoRef}
              key={`${playerState.id}-${transcode}-${transcodeStart}`}
              src={withAuthUrl(
                transcode
                  ? `${playerState.streamUrl}?transcode=1&t=${transcodeStart}`
                  : playerState.streamUrl
              )}
              crossOrigin={playerState.hasSubtitles && playerState.subtitleUrl ? "anonymous" : undefined}
              controls
              autoPlay
              playsInline
              onLoadedMetadata={() => {
                if (!transcode && playerState.resumeAt > 10 && videoRef.current) {
                  videoRef.current.currentTime = playerState.resumeAt;
                }
              }}
              onError={() => {
                if (!transcode) {
                  setTranscodeStart(Math.floor(playerState.resumeAt || 0));
                  setTranscode(true);
                  onToast?.("Switching to compatibility transcode...", "info");
                }
              }}
              onTimeUpdate={handleVideoTimeUpdate}
              onPause={() => persistProgress(null)}
              onEnded={() => {
                persistProgress(true);
                if (autoNext && nextEpInfo) playNextEpisode();
              }}
              className="w-full max-h-[68vh] rounded-2xl bg-black"
            >
              {playerState.hasSubtitles && playerState.subtitleUrl && (
                <track
                  kind="subtitles"
                  src={withAuthUrl(playerState.subtitleUrl)}
                  srcLang="en"
                  label="Subtitles"
                  default
                />
              )}
            </video>
          </div>

          <div className="flex items-center justify-between gap-2 px-4 pt-2 shrink-0">
            <button
              onClick={() => {
                if (!transcode) {
                  setTranscodeStart(videoRef.current ? Math.floor(videoRef.current.currentTime || 0) : 0);
                  setTranscode(true);
                } else {
                  setTranscode(false);
                }
              }}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-medium border ${
                transcode ? "border-indigo-500 bg-indigo-600/30 text-indigo-200" : "border-slate-700 text-slate-300"
              }`}
            >
              {transcode ? "Compatibility Transcode: ON" : "Direct Stream"}
            </button>

            {nextEpInfo && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setAutoNext((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] border ${
                    autoNext ? "border-emerald-500/40 text-emerald-300" : "border-slate-700 text-slate-400"
                  }`}
                >
                  Auto-Next: {autoNext ? "ON" : "OFF"}
                </button>
                <button
                  onClick={playNextEpisode}
                  className="px-3.5 py-1.5 rounded-xl primary-btn text-[11px] flex items-center gap-1"
                >
                  <SkipForward className="w-3.5 h-3.5" /> Next Ep
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}