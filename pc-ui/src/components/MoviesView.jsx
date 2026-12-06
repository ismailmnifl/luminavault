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
  Layers,
  ShieldOff,
  SkipForward,
  Clapperboard,
  Users,
  Sun,
  Sparkles,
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

export default function MoviesView({ onToast, refreshTick, activeProfileId = 1 }) {
  const [subTab, setSubTab] = useState("movies");
  const [movies, setMovies] = useState([]);
  const [seriesList, setSeriesList] = useState([]);
  const [animeList, setAnimeList] = useState([]);
  const [moreList, setMoreList] = useState([]);
  const [moreFilter, setMoreFilter] = useState("all");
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
  const [quality, setQuality] = useState("original");
  const [toneMap, setToneMap] = useState(false);
  const [tracksInfo, setTracksInfo] = useState(null);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [selectedSubTrack, setSelectedSubTrack] = useState("");
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [autoNext] = useState(true);

  // SyncPlay
  const [syncRoom, setSyncRoom] = useState(null);
  const [syncJoinCode, setSyncJoinCode] = useState("");

  const videoRef = useRef(null);
  const lastSavedRef = useRef(0);

  const loadMovies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMovies(query, activeProfileId);
      setMovies(res.movies || []);
      setSeriesList(res.series || []);
      setAnimeList(res.anime || []);
      setMoreList(res.more || []);
      setContinueWatching(res.continue_watching || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [query, activeProfileId, onToast]);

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
        await api.saveMovieProgress(playerState.id, current, dur, completed, activeProfileId);
      } catch {
        // ignore
      }
    },
    [playerState, transcode, transcodeStart, activeProfileId]
  );

  const closePlayer = useCallback(async () => {
    await persistProgress(null);
    setPlayerState(null);
    setSyncRoom(null);
    setTracksInfo(null);
    loadMovies();
  }, [persistProgress, loadMovies]);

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

  // SyncPlay polling loop
  useEffect(() => {
    if (!syncRoom?.code || !playerState) return;
    const timer = setInterval(async () => {
      try {
        const room = await api.getSyncPlay(syncRoom.code, "PC");
        setSyncRoom(room);
        const v = videoRef.current;
        if (!v) return;
        const livePos = (transcode ? transcodeStart : 0) + (v.currentTime || 0);
        if (!transcode && Math.abs(livePos - room.live_position) > 2.5) {
          v.currentTime = room.live_position;
        }
        if (room.playing && v.paused) v.play().catch(() => {});
        if (!room.playing && !v.paused) v.pause();
      } catch {
        // ignore
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [syncRoom?.code, playerState, transcode, transcodeStart]);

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

  const startPlayback = async ({
    id,
    title,
    streamUrl,
    subtitleUrl,
    hasSubtitles,
    resumeAt = 0,
    introStart = null,
    introEnd = null,
    seriesContext = null,
  }) => {
    lastSavedRef.current = 0;
    const cleanResume = resumeAt > 10 ? resumeAt : 0;
    setTranscode(false);
    setTranscodeStart(0);
    setQuality("original");
    setToneMap(false);
    setSelectedAudioTrack(0);
    setSelectedSubTrack("");
    setCurrentTimeSec(cleanResume);
    setPlayerState({
      id,
      title,
      streamUrl,
      subtitleUrl,
      hasSubtitles,
      resumeAt: cleanResume,
      introStart,
      introEnd,
      seriesContext,
    });
    try {
      const tInfo = await api.getMovieTracks(id);
      setTracksInfo(tInfo);
      if (tInfo?.recommended_mode === "full_transcode" || tInfo?.recommended_mode === "audio_transcode") {
        setTranscodeStart(Math.floor(cleanResume));
        setTranscode(true);
      }
    } catch {
      setTracksInfo(null);
    }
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
      introStart: ep.intro_start,
      introEnd: ep.intro_end,
      seriesContext: { seriesObj, seasonKey: nextS },
    });
  };

  const handleVideoTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !playerState?.id) return;
    const cur = (transcode ? transcodeStart : 0) + (v.currentTime || 0);
    setCurrentTimeSec(cur);
    const now = Date.now();
    if (now - lastSavedRef.current > 5000) {
      lastSavedRef.current = now;
      const dur = v.duration && isFinite(v.duration) ? v.duration : 0;
      api.saveMovieProgress(playerState.id, cur, dur, null, activeProfileId).catch(() => {});
    }
  };

  const switchTranscodeWithPosition = (nextTranscode, nextQuality = quality, nextAudio = selectedAudioTrack, nextTone = toneMap) => {
    const v = videoRef.current;
    const absPos = v ? Math.floor((transcode ? transcodeStart : 0) + (v.currentTime || 0)) : Math.floor(currentTimeSec);
    setQuality(nextQuality);
    setSelectedAudioTrack(nextAudio);
    setToneMap(nextTone);
    if (nextTranscode) {
      setTranscodeStart(absPos);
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

  const showSkipIntro =
    playerState?.introStart != null &&
    playerState?.introEnd != null &&
    currentTimeSec >= playerState.introStart &&
    currentTimeSec < playerState.introEnd;

  const activeSubtitleSrc =
    selectedSubTrack !== ""
      ? `/api/movies/${playerState?.id}/subtitles?track=${selectedSubTrack}`
      : playerState?.hasSubtitles
      ? playerState.subtitleUrl
      : null;

  const videoSrc = playerState
    ? transcode
      ? `${playerState.streamUrl}?transcode=1&t=${transcodeStart}&quality=${encodeURIComponent(quality)}&audio_track=${selectedAudioTrack}&tone_map=${toneMap ? "true" : "false"}`
      : playerState.streamUrl
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-[#1E293B] p-1 rounded-xl border border-slate-200 dark:border-[#374151]">
            <button
              onClick={() => setSubTab("movies")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "movies" ? "lv-btn-primary shadow-sm" : "text-slate-600 dark:text-[#94A3B8]"
              }`}
            >
              <Film className="w-3.5 h-3.5" /> Movies ({movies.length})
            </button>
            <button
              onClick={() => setSubTab("series")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "series" ? "lv-btn-primary shadow-sm" : "text-slate-600 dark:text-[#94A3B8]"
              }`}
            >
              <Tv className="w-3.5 h-3.5" /> TV Series ({seriesList.length})
            </button>
            <button
              onClick={() => setSubTab("anime")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "anime" ? "lv-btn-primary shadow-sm" : "text-slate-600 dark:text-[#94A3B8]"
              }`}
            >
              <Clapperboard className="w-3.5 h-3.5" /> Anime ({animeList.length})
            </button>
            <button
              onClick={() => setSubTab("more")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                subTab === "more" ? "lv-btn-primary shadow-sm" : "text-slate-600 dark:text-[#94A3B8]"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> More ({moreList.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${subTab}...`}
              className="w-full pl-10 pr-4 py-2 rounded-xl text-xs bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] outline-none focus:border-[#3B82F6]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleFetchPosters}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-[#374151] bg-white dark:bg-[#1E293B] hover:border-[#3B82F6]"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#3B82F6]" /> Fetch Posters &amp; Group
          </button>
          <button
            onClick={handleScourPc}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold lv-btn-primary shadow-glow"
          >
            <Radar className="w-3.5 h-3.5" /> Scour PC
          </button>
        </div>
      </div>

      {continueWatching.length > 0 && !query && (
        <div className="glass-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-[#3B82F6] fill-current" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Continue Watching</h3>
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
                  className="shrink-0 w-44 rounded-2xl overflow-hidden bg-[#0F172A] border border-[#374151] hover:border-[#3B82F6] cursor-pointer group"
                >
                  <div className="relative aspect-video bg-[#0B1020]">
                    {cw.poster_url ? (
                      <img src={cw.poster_url} alt={cw.title} className="w-full h-full object-cover opacity-85" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center"><Film className="w-6 h-6 text-[#3B82F6]" /></div>
                    )}
                    <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                      <div className="w-9 h-9 rounded-full lv-btn-primary text-white flex items-center justify-center"><Play className="w-4 h-4 fill-current ml-0.5" /></div>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-[#1E293B]">
                      <div className="h-full bg-[#3B82F6]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="p-2.5">
                    <p className="text-xs font-semibold text-white truncate">{cw.title}</p>
                    <p className="text-[10px] text-[#94A3B8] truncate">Resume at {formatTime(cw.watch_progress)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="aspect-[2/3] rounded-2xl bg-slate-200 dark:bg-[#1E293B] animate-pulse" />)}
        </div>
      ) : subTab === "movies" ? (
        movies.length === 0 ? (
          <div className="glass-card p-12 text-center">
            <Film className="w-10 h-10 text-[#3B82F6] mx-auto mb-3" />
            <h3 className="text-base font-semibold">No movies found yet</h3>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {movies.map((mv) => (
              <div key={mv.id} onClick={() => setActiveMovie(mv)} className="group glass-card overflow-hidden cursor-pointer hover:-translate-y-1 hover:border-[#3B82F6]/60">
                <div className="relative aspect-[2/3] bg-[#0F172A] overflow-hidden">
                  {mv.poster_url ? (
                    <img src={mv.poster_url} alt={mv.title || mv.clean_title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center"><Film className="w-9 h-9 text-[#3B82F6] mb-2" /><span className="text-xs font-medium text-slate-200 line-clamp-3">{mv.title || mv.clean_title}</span></div>
                  )}
                  {mv.rating > 0 && <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 text-[#F59E0B] text-[11px] font-semibold"><Star className="w-3 h-3 fill-current" />{mv.rating}</div>}
                  <button onClick={(e) => { e.stopPropagation(); handleExcludeFolder(mv.id, mv.title || mv.clean_title); }} className="absolute top-2.5 left-2.5 p-1.5 rounded-lg bg-black/70 hover:bg-[#EF4444] text-white opacity-0 group-hover:opacity-100"><ShieldOff className="w-3.5 h-3.5" /></button>
                </div>
                <div className="p-3">
                  <h4 className="text-xs font-semibold truncate">{mv.title || mv.clean_title}</h4>
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8] mt-1">
                    <span>{mv.release_year || "Movie"}</span>
                    {mv.runtime > 0 && <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {mv.runtime}m</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : subTab === "more" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "all", label: "All" },
              { id: "podcast", label: "Podcasts" },
              { id: "youtube", label: "YouTube" },
              { id: "documentary", label: "Documentaries" },
              { id: "other", label: "Other" },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setMoreFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  moreFilter === f.id
                    ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]"
                    : "border-slate-200 dark:border-[#374151] text-[#94A3B8] hover:text-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {(() => {
            const filteredMore = moreFilter === "all" ? moreList : moreList.filter((m) => m.media_kind === moreFilter);
            if (filteredMore.length === 0) {
              return (
                <div className="glass-card p-12 text-center space-y-2">
                  <Sparkles className="w-10 h-10 text-[#3B82F6] mx-auto" />
                  <h3 className="text-base font-semibold">No items in this category yet</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Open any video and assign it to Podcast, YouTube, Documentary, or Other.
                  </p>
                </div>
              );
            }
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {filteredMore.map((mv) => (
                  <div key={mv.id} onClick={() => setActiveMovie(mv)} className="group glass-card overflow-hidden cursor-pointer hover:-translate-y-1 hover:border-[#3B82F6]/60">
                    <div className="relative aspect-[2/3] bg-[#0F172A] overflow-hidden">
                      {mv.poster_url ? (
                        <img src={mv.poster_url} alt={mv.title || mv.clean_title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center"><Film className="w-9 h-9 text-[#3B82F6] mb-2" /><span className="text-xs font-medium text-slate-200 line-clamp-3">{mv.title || mv.clean_title}</span></div>
                      )}
                      <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/75 text-[#06B6D4] text-[10px] font-semibold capitalize">
                        {mv.media_kind}
                      </div>
                    </div>
                    <div className="p-3">
                      <h4 className="text-xs font-semibold truncate">{mv.title || mv.clean_title}</h4>
                      <div className="flex items-center justify-between text-[11px] text-[#94A3B8] mt-1">
                        <span className="capitalize">{mv.media_kind}</span>
                        {mv.runtime > 0 && <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {mv.runtime}m</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      ) : activeShowsList.length === 0 ? (
        <div className="glass-card p-12 text-center"><Tv className="w-10 h-10 text-[#3B82F6] mx-auto mb-3" /><h3 className="text-base font-semibold">No {subTab === "anime" ? "Anime" : "TV Series"} grouped yet</h3></div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {activeShowsList.map((s) => (
            <div key={s.series_title} onClick={() => openSeries(s)} className="group glass-card overflow-hidden cursor-pointer hover:-translate-y-1 hover:border-[#3B82F6]/60">
              <div className="relative aspect-[2/3] bg-[#0F172A] overflow-hidden">
                {s.poster_url ? (
                  <img src={s.poster_url} alt={s.series_title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center"><Tv className="w-9 h-9 text-[#06B6D4] mb-2" /><span className="text-xs font-semibold text-slate-200 line-clamp-3">{s.series_title}</span></div>
                )}
                <div className="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-semibold flex items-center gap-1"><Layers className="w-3 h-3 text-[#06B6D4]" />{s.season_count}S • {s.episode_count} Ep</div>
              </div>
              <div className="p-3">
                <h4 className="text-xs font-semibold truncate">{s.series_title}</h4>
                <p className="text-[11px] text-[#94A3B8] mt-1">{s.release_year || (subTab === "anime" ? "Anime" : "Series")} • {s.episode_count} episodes</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeSeries && (
        <div onClick={() => setActiveSeries(null)} className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] rounded-3xl shadow-2xl my-auto relative">
            <div className="sticky top-3 z-30 flex justify-end pr-3 pt-3 -mb-12 pointer-events-none">
              <button onClick={() => setActiveSeries(null)} className="pointer-events-auto p-2.5 rounded-full bg-black/75 text-white"><X className="w-5 h-5" /></button>
            </div>
            <div className="relative h-56 sm:h-72 bg-[#0B1020]">
              {activeSeries.backdrop_url && <img src={activeSeries.backdrop_url} alt={activeSeries.series_title} className="w-full h-full object-cover opacity-55" />}
              <div className="absolute inset-0 bg-gradient-to-t from-white dark:from-[#0F172A] via-transparent to-black/40" />
            </div>
            <div className="px-6 pb-6 -mt-16 relative space-y-5">
              <div className="flex flex-col sm:flex-row gap-5">
                {activeSeries.poster_url && <img src={activeSeries.poster_url} alt={activeSeries.series_title} className="w-32 rounded-2xl shadow-xl border border-white/10 shrink-0 self-start" />}
                <div className="space-y-2.5 pt-2 sm:pt-10 flex-1">
                  <h2 className="text-2xl font-bold">{activeSeries.series_title}</h2>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8] line-clamp-3">{activeSeries.overview || "Stored locally on your PC."}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {["movie", "series", "anime"].map((kind) => (
                      <button key={kind} onClick={() => handleChangeKind(activeSeries.primary_id, kind)} disabled={activeSeries.media_kind === kind} className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize border ${activeSeries.media_kind === kind ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]" : "border-[#374151]"}`}>
                        {kind}
                      </button>
                    ))}
                    <button onClick={() => handleExcludeFolder(activeSeries.primary_id, activeSeries.series_title)} className="ml-auto flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/30 text-[11px] font-semibold">
                      <ShieldOff className="w-3.5 h-3.5" /> Exclude Folder
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200 dark:border-[#374151]">
                {Object.keys(activeSeries.seasons || {}).map((sNum) => (
                  <button key={sNum} onClick={() => setActiveSeason(sNum)} className={`shrink-0 px-4 py-2 rounded-t-xl text-xs font-semibold border-b-2 ${activeSeason === sNum ? "border-[#3B82F6] text-[#3B82F6] bg-[#3B82F6]/10" : "border-transparent text-[#94A3B8]"}`}>
                    Season {sNum} ({activeSeries.seasons[sNum].length})
                  </button>
                ))}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-[#374151] pr-1">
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
                        introStart: ep.intro_start,
                        introEnd: ep.intro_end,
                        seriesContext: { seriesObj: activeSeries, seasonKey: activeSeason },
                      })
                    }
                    className="py-3 px-3 rounded-xl hover:bg-[#3B82F6]/10 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] font-bold text-xs flex items-center justify-center shrink-0">E{String(ep.episode_number ?? idx + 1).padStart(2, "0")}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{ep.episode_title}</p>
                        <p className="text-[11px] text-[#94A3B8] truncate">{ep.filename}</p>
                      </div>
                    </div>
                    <button className="px-3 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold flex items-center gap-1.5 shrink-0"><Play className="w-3.5 h-3.5 fill-current" />Play</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeMovie && (
        <div onClick={() => setActiveMovie(null)} className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] rounded-3xl shadow-2xl my-auto relative">
            <div className="sticky top-3 z-30 flex justify-end pr-3 pt-3 -mb-12 pointer-events-none">
              <button onClick={() => setActiveMovie(null)} className="pointer-events-auto p-2.5 rounded-full bg-black/75 text-white"><X className="w-5 h-5" /></button>
            </div>
            <div className="relative h-64 sm:h-80 bg-[#0B1020]">
              {activeMovie.backdrop_url && <img src={activeMovie.backdrop_url} alt={activeMovie.title} className="w-full h-full object-cover opacity-65" />}
              <div className="absolute inset-0 bg-gradient-to-t from-white dark:from-[#0F172A] via-transparent to-black/40" />
            </div>
            <div className="px-6 pb-6 -mt-20 relative flex flex-col sm:flex-row gap-6">
              {activeMovie.poster_url && <img src={activeMovie.poster_url} alt={activeMovie.title} className="w-36 rounded-2xl shadow-xl border border-white/10 shrink-0 self-start" />}
              <div className="flex-1 space-y-3 pt-2 sm:pt-12">
                <h2 className="text-2xl font-bold">{activeMovie.title || activeMovie.clean_title}</h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8]">{activeMovie.overview || "Stored locally on your Windows PC."}</p>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-[#94A3B8] mr-1">Category:</span>
                  {[
                    { id: "movie", label: "Movie" },
                    { id: "series", label: "Series" },
                    { id: "anime", label: "Anime" },
                    { id: "podcast", label: "Podcast" },
                    { id: "youtube", label: "YouTube" },
                    { id: "documentary", label: "Documentary" },
                    { id: "other", label: "Other" },
                  ].map((k) => (
                    <button
                      key={k.id}
                      onClick={() => handleChangeKind(activeMovie.id, k.id)}
                      disabled={(activeMovie.media_kind || "movie") === k.id}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                        (activeMovie.media_kind || "movie") === k.id
                          ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]"
                          : "border-[#374151] hover:border-[#3B82F6]"
                      }`}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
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
                        introStart: activeMovie.intro_start,
                        introEnd: activeMovie.intro_end,
                      })
                    }
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl lv-btn-primary text-xs font-semibold shadow-glow"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {activeMovie.watch_progress > 10 && !activeMovie.watch_completed ? `Resume (${formatTime(activeMovie.watch_progress)})` : "Watch Now"}
                  </button>
                  <button onClick={() => handleExcludeFolder(activeMovie.id, activeMovie.title || activeMovie.clean_title)} className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/30 text-xs font-semibold">
                    <ShieldOff className="w-4 h-4" /> Exclude Folder
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Universal Video Player Overlay with Audio/Sub Tracks, Quality, HDR Tone-Map, Skip Intro & SyncPlay */}
      {playerState && (
        <div className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-5xl rounded-2xl overflow-hidden border border-[#374151] bg-black relative">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[#0B1020] text-white">
              <span className="text-xs font-medium truncate max-w-[200px]">{playerState.title}</span>
              <div className="flex flex-wrap items-center gap-2">
                {tracksInfo?.audio_tracks?.length > 1 && (
                  <select
                    value={selectedAudioTrack}
                    onChange={(e) => switchTranscodeWithPosition(true, quality, Number(e.target.value), toneMap)}
                    className="bg-[#1E293B] border border-[#374151] rounded-lg px-2 py-1 text-[11px]"
                  >
                    {tracksInfo.audio_tracks.map((at) => (
                      <option key={at.index} value={at.index}>{at.title}</option>
                    ))}
                  </select>
                )}

                {tracksInfo?.subtitle_tracks?.length > 0 && (
                  <select
                    value={selectedSubTrack}
                    onChange={(e) => setSelectedSubTrack(e.target.value)}
                    className="bg-[#1E293B] border border-[#374151] rounded-lg px-2 py-1 text-[11px]"
                  >
                    <option value="">Sub: External / Off</option>
                    {tracksInfo.subtitle_tracks.map((st) => (
                      <option key={st.index} value={String(st.index)}>{st.title}</option>
                    ))}
                  </select>
                )}

                <select
                  value={quality}
                  onChange={(e) => {
                    const nextQ = e.target.value;
                    switchTranscodeWithPosition(nextQ !== "original" ? true : transcode, nextQ, selectedAudioTrack, toneMap);
                  }}
                  className="bg-[#1E293B] border border-[#374151] rounded-lg px-2 py-1 text-[11px]"
                >
                  <option value="original">Original</option>
                  <option value="1080p">1080p (8M)</option>
                  <option value="720p">720p (4M)</option>
                  <option value="480p">480p (1.5M)</option>
                </select>

                <button
                  onClick={() => switchTranscodeWithPosition(true, quality, selectedAudioTrack, !toneMap)}
                  className={`text-[11px] px-2 py-1 rounded-lg border flex items-center gap-1 ${
                    toneMap ? "border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]" : "border-[#374151] text-[#94A3B8]"
                  }`}
                  title="HDR-to-SDR Tone Mapping"
                >
                  <Sun className="w-3 h-3" /> SDR
                </button>

                <button
                  onClick={() => switchTranscodeWithPosition(!transcode)}
                  className={`text-[11px] px-2.5 py-1 rounded-lg border ${
                    transcode ? "border-[#3B82F6] bg-[#3B82F6]/30 text-blue-200" : "border-[#374151] text-[#94A3B8]"
                  }`}
                >
                  {transcode ? "Transcode: ON" : `Direct (${tracksInfo?.recommended_mode || "auto"})`}
                </button>

                {playerState.introEnd == null && currentTimeSec > 10 && currentTimeSec < 300 && (
                  <button
                    onClick={async () => {
                      await api.setMovieIntro(playerState.id, 0, Math.round(currentTimeSec));
                      setPlayerState((p) => ({ ...p, introStart: 0, introEnd: Math.round(currentTimeSec) }));
                      onToast?.(`Intro end saved at ${formatTime(currentTimeSec)}`, "success");
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-[#1E293B] border border-[#374151] text-[#94A3B8] hover:text-white"
                  >
                    Mark Intro End
                  </button>
                )}

                {!syncRoom ? (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={async () => {
                        const room = await api.createSyncPlay(playerState.id, "PC");
                        setSyncRoom(room);
                        onToast?.(`SyncPlay Room Code: ${room.code}`, "success");
                      }}
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#3B82F6] text-slate-200 flex items-center gap-1"
                    >
                      <Users className="w-3 h-3" /> SyncPlay
                    </button>
                    <input
                      value={syncJoinCode}
                      onChange={(e) => setSyncJoinCode(e.target.value.toUpperCase())}
                      placeholder="Code"
                      className="w-16 px-2 py-1 rounded-lg bg-[#0F172A] border border-[#374151] text-[11px]"
                    />
                    {syncJoinCode.length >= 4 && (
                      <button
                        onClick={async () => {
                          const room = await api.getSyncPlay(syncJoinCode, "PC");
                          setSyncRoom(room);
                        }}
                        className="text-[11px] px-2 py-1 rounded-lg bg-[#3B82F6] text-white"
                      >
                        Join
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] px-2.5 py-1 rounded-lg bg-[#10B981]/20 text-[#10B981] border border-[#10B981]/40 font-mono">
                    SyncPlay: {syncRoom.code}
                  </span>
                )}

                {nextEpInfo && (
                  <button onClick={playNextEpisode} className="text-[11px] px-3 py-1 rounded-lg lv-btn-primary font-semibold flex items-center gap-1">
                    <SkipForward className="w-3.5 h-3.5" /> Next Ep
                  </button>
                )}

                <button onClick={closePlayer} className="text-[#94A3B8] hover:text-white p-1"><X className="w-5 h-5" /></button>
              </div>
            </div>

            <div className="relative">
              <video
                ref={videoRef}
                key={`${playerState.id}-${transcode}-${transcodeStart}-${quality}-${selectedAudioTrack}-${toneMap}`}
                src={videoSrc}
                controls
                autoPlay
                onLoadedMetadata={() => {
                  if (!transcode && playerState.resumeAt > 10 && videoRef.current) {
                    videoRef.current.currentTime = playerState.resumeAt;
                  }
                }}
                onPlay={() => {
                  if (syncRoom && videoRef.current) {
                    const pos = (transcode ? transcodeStart : 0) + (videoRef.current.currentTime || 0);
                    api.updateSyncPlay(syncRoom.code, { playing: true, position: pos, participant: "PC" }).catch(() => {});
                  }
                }}
                onPause={() => {
                  persistProgress(null);
                  if (syncRoom && videoRef.current) {
                    const pos = (transcode ? transcodeStart : 0) + (videoRef.current.currentTime || 0);
                    api.updateSyncPlay(syncRoom.code, { playing: false, position: pos, participant: "PC" }).catch(() => {});
                  }
                }}
                onTimeUpdate={handleVideoTimeUpdate}
                onEnded={() => {
                  persistProgress(true);
                  if (autoNext && nextEpInfo) playNextEpisode();
                }}
                className="w-full max-h-[78vh] bg-black"
              >
                {activeSubtitleSrc && <track kind="subtitles" src={activeSubtitleSrc} srcLang="en" label="Subtitles" default />}
              </video>

              {showSkipIntro && (
                <button
                  onClick={() => {
                    if (videoRef.current && playerState.introEnd) {
                      if (transcode) {
                        setTranscodeStart(Math.floor(playerState.introEnd));
                      } else {
                        videoRef.current.currentTime = playerState.introEnd;
                      }
                    }
                  }}
                  className="absolute bottom-16 right-6 px-4 py-2 rounded-xl lv-btn-primary text-xs font-bold shadow-xl flex items-center gap-1.5"
                >
                  <SkipForward className="w-4 h-4" /> Skip Intro
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}