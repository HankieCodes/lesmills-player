import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyFile, fileNameOf, VIDEO_EXTENSIONS } from "../shared/files";
import { runOnce } from "../shared/once";
import { buildTracks, orderTracksByVideoStart } from "../shared/tracks";
import {
  addPaths,
  cycleVideoLabel,
  emptyWorkspace,
  removeAllTracks,
  removeManualAlignment,
  removePath,
  removeTrack,
  replaceTrackFile,
  replaceVideoPath,
  setManualAlignment,
  setMp3Audio,
  setPrimaryVideo,
  setTrackPair,
  setVideoAudio,
  setVideoCaptions,
  setVideoLabel,
} from "../shared/workspace";
import type { Alignment, CaptionSource, LrcCue, LrcLoadResult, Track, TrackStartOverride, WorkspaceFile } from "../shared/types";
import { findCurrentTrack, isAligned, mp3TimeForTrack, planSync, remapMasterTime, targetForTile } from "../sync/clock";
import { AlignmentEditor, type AlignmentEdit, type AlignmentEditorVideo } from "./components/AlignmentEditor";
import { AboutModal } from "./components/AboutModal";
import { ChoreographyTile, type Mp3ToggleState, type VideoColumn } from "./components/ChoreographyTile";
import { LabelModal } from "./components/LabelModal";
import { DropdownMenu, MenuItem, MenuSeparator } from "./components/Menu";
import { Mp3Menu } from "./components/Mp3Menu";
import { TransportBar } from "./components/TransportBar";
import { VideoTile } from "./components/VideoTile";
import { uiLog, type UiLogLevel } from "./logging";
import type { LoopRange, VideoAnalysis } from "./types";

const UI_UPDATE_MS = 100;
const SAVE_DEBOUNCE_MS = 300;
const WIKI_URL = "https://github.com/HankieCodes/lesmills-player/wiki";
const NO_ANALYSIS: VideoAnalysis = { sig: null, alignment: null, report: null, running: null, error: null };

interface PlaybackView {
  videos: Array<{ path: string; alignment: Alignment | null; isReference: boolean }>;
  durationSec: number;
}

interface Mp3Info {
  trackKey: string | null;
  mp3Path: string | null;
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function clockText(sec: number): string {
  const s = Math.max(0, sec);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
}

/** Assigning currentTime again cancels an in-flight seek, so only seek when really needed. */
function seekElement(el: HTMLMediaElement, targetSec: number): void {
  if (Math.abs(el.currentTime - targetSec) <= 0.02) return;
  el.currentTime = targetSec;
}

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceFile>(emptyWorkspace);
  const [ready, setReady] = useState(false);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = useState<Record<string, VideoAnalysis>>({});
  const [captions, setCaptions] = useState<Record<string, CaptionSource | null>>({});
  const [lrcs, setLrcs] = useState<Record<string, LrcLoadResult["lrc"]>>({});
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeedState] = useState(1);
  const [loop, setLoop] = useState<LoopRange | null>(null);
  const [timeSec, setTimeSec] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [alignmentEditorKey, setAlignmentEditorKey] = useState<string | null>(null);
  const [labelModalPath, setLabelModalPath] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);

  const masterRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const loopRef = useRef<LoopRange | null>(null);
  loopRef.current = loop;
  const videoEls = useRef(new Map<string, HTMLVideoElement>());
  const viewRef = useRef<PlaybackView>({ videos: [], durationSec: 0 });
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const lrcsRef = useRef(lrcs);
  lrcsRef.current = lrcs;
  const lrcLoads = useRef(new Map<string, Promise<LrcLoadResult | null>>());
  const captionLoads = useRef(new Map<string, Promise<CaptionSource | null>>());
  // Set synchronously by the existence effect (which runs before analysis) so a missing file
  // is never analyzed while the check is in flight.
  const existsDoneRef = useRef(false);
  const reportedLrcFailures = useRef(new Set<string>());
  const mp3Ref = useRef<HTMLAudioElement>(null);
  const mp3InfoRef = useRef<Mp3Info>({ trackKey: null, mp3Path: null });
  const mp3PlayFailed = useRef(new Set<string>());
  const mp3IdleWarned = useRef(new Set<string>());
  const primaryWarned = useRef<string | null>(null);
  const lastReferencePath = useRef<string | null>(null);

  /** Every user-visible message is logged first, at the level it deserves. */
  const showMessage = useCallback((text: string | null, level: UiLogLevel = "info") => {
    if (text !== null) uiLog(level, text);
    setMessage(text);
  }, []);

  const tracks = useMemo(
    () => buildTracks(workspace.mp3s, workspace.lrcs, workspace.trackPairs, workspace.trackIdentities),
    [workspace.mp3s, workspace.lrcs, workspace.trackPairs, workspace.trackIdentities],
  );
  const analyzable = useMemo(
    () =>
      tracks
        .filter((t) => t.mp3Path !== null && !missing.has(t.mp3Path))
        .map((t) => ({ trackKey: t.key, mp3Path: t.mp3Path as string })),
    [tracks, missing],
  );
  const sig = useMemo(() => analyzable.map((t) => `${t.trackKey}=${t.mp3Path}`).join("|"), [analyzable]);
  const manualStartsFor = useCallback(
    (videoPath: string): TrackStartOverride[] =>
      workspace.manualAlignments
        .filter((m) => m.videoPath === videoPath)
        .map((m) => ({ trackKey: m.trackKey, startSec: m.startSec, method: m.method, confidence: m.confidence }))
        .sort((a, b) => a.trackKey.localeCompare(b.trackKey)),
    [workspace.manualAlignments],
  );

  const videos = useMemo(
    () =>
      workspace.videos.map((v) => ({
        ...v,
        fileName: fileNameOf(v.path),
        missing: missing.has(v.path),
        analysis: analysis[v.path] as VideoAnalysis | undefined,
        alignment: analysis[v.path]?.alignment ?? null,
      })),
    [workspace.videos, missing, analysis],
  );
  const reference = videos.find((v) => v.path === workspace.primaryVideoPath && !v.missing) ?? videos.find((v) => !v.missing) ?? null;
  const refAlignment = reference?.alignment ?? null;
  const orderedTracks = useMemo(() => orderTracksByVideoStart(tracks, refAlignment), [tracks, refAlignment]);
  const durationSec = (reference && durations[reference.path]) || refAlignment?.video.durationSec || 0;
  const playableCount = videos.filter((v) => !v.missing).length;

  viewRef.current = {
    videos: videos.filter((v) => !v.missing).map((v) => ({ path: v.path, alignment: v.alignment, isReference: v === reference })),
    durationSec,
  };

  // Path keys keep settings-only changes (label, volume, captions) out of the exists/analysis effects.
  const videoPaths = useMemo(() => workspace.videos.map((v) => v.path), [workspace.videos]);
  const lrcPaths = useMemo(() => workspace.lrcs, [workspace.lrcs]);
  const filePaths = useMemo(() => [...videoPaths, ...workspace.mp3s, ...lrcPaths], [videoPaths, workspace.mp3s, lrcPaths]);
  const videoPathsKey = useMemo(() => videoPaths.join("\u0000"), [videoPaths]);
  const lrcPathsKey = useMemo(() => lrcPaths.join("\u0000"), [lrcPaths]);
  const filePathsKey = useMemo(() => filePaths.join("\u0000"), [filePaths]);
  const filePathsRef = useRef(filePaths);
  filePathsRef.current = filePaths;
  const lrcPathsRef = useRef(lrcPaths);
  lrcPathsRef.current = lrcPaths;
  const videoPathsRef = useRef(videoPaths);
  videoPathsRef.current = videoPaths;

  const syncElements = useCallback((masterSec: number, forceSeek: boolean) => {
    const { videos: list } = viewRef.current;
    const refAlign = list.find((v) => v.isReference)?.alignment ?? null;
    for (const video of list) {
      const el = videoEls.current.get(video.path);
      if (!el) continue;
      const { targetSec } = targetForTile(refAlign, video.alignment, masterSec, video.isReference);
      const outside = targetSec === null || targetSec < 0 || (el.duration > 0 && targetSec > el.duration);
      if (outside) {
        if (!el.paused) el.pause();
        continue;
      }
      if (forceSeek) seekElement(el, targetSec);
      if (!playingRef.current) continue;
      if (el.paused) void el.play().catch(() => undefined);
      const plan = planSync(el.currentTime, targetSec, { baseRate: speedRef.current });
      if (plan.action === "hard-seek") seekElement(el, plan.targetSec);
      if (el.playbackRate !== plan.rate) el.playbackRate = plan.rate;
    }
  }, []);

  /** The optional MP3 layer follows the same master clock as the videos. */
  const syncMp3 = useCallback(
    (masterSec: number, forceSeek: boolean) => {
      const el = mp3Ref.current;
      if (el === null) return;
      const info = mp3InfoRef.current;
      if (info.mp3Path === null || info.trackKey === null) {
        if (!el.paused) el.pause();
        return;
      }
      const refAlign = viewRef.current.videos.find((v) => v.isReference)?.alignment ?? null;
      if (!isAligned(refAlign)) {
        if (!el.paused) el.pause();
        return;
      }
      const track = findCurrentTrack(refAlign, masterSec);
      if (track === null || track.trackKey !== info.trackKey) {
        if (!el.paused) el.pause();
        return;
      }
      const targetSec = Math.max(0, mp3TimeForTrack(track, masterSec));
      if (forceSeek) seekElement(el, targetSec);
      if (!playingRef.current) return;
      if (el.paused) {
        const key = info.trackKey;
        const mp3Path = info.mp3Path;
        void el.play().catch((error: unknown) => {
          if (mp3PlayFailed.current.has(key)) return;
          mp3PlayFailed.current.add(key);
          uiLog("warn", `MP3 play failed for ${mp3Path}`, error);
          showMessage(`Could not play ${fileNameOf(mp3Path)} (see log).`, "warn");
        });
      }
      const plan = planSync(el.currentTime, targetSec, { baseRate: speedRef.current, hardToleranceSec: 0.3 });
      if (plan.action === "hard-seek") seekElement(el, plan.targetSec);
      if (el.playbackRate !== plan.rate) el.playbackRate = plan.rate;
    },
    [showMessage],
  );

  const seek = useCallback(
    (sec: number) => {
      const max = viewRef.current.durationSec;
      const clamped = Math.max(0, max > 0 ? Math.min(sec, max) : sec);
      masterRef.current = clamped;
      setTimeSec(clamped);
      syncElements(clamped, true);
      syncMp3(clamped, true);
    },
    [syncElements, syncMp3],
  );

  const pauseAll = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    for (const el of videoEls.current.values()) el.pause();
    mp3Ref.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (playingRef.current) {
      pauseAll();
      return;
    }
    if (viewRef.current.videos.length === 0) return;
    playingRef.current = true;
    setPlaying(true);
    syncElements(masterRef.current, true);
    syncMp3(masterRef.current, true);
  }, [pauseAll, syncElements, syncMp3]);

  // Virtual master clock + sync loop.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    let lastUi = 0;
    const tick = (ts: number) => {
      const dt = last === null ? 0 : (ts - last) / 1000;
      last = ts;
      let forceSeek = false;
      masterRef.current += dt * speedRef.current;
      const range = loopRef.current;
      if (range && masterRef.current >= range.endSec) {
        masterRef.current = range.startSec;
        forceSeek = true;
      }
      const max = viewRef.current.durationSec;
      if (max > 0 && masterRef.current >= max) {
        masterRef.current = max;
        setTimeSec(max);
        pauseAll();
        return;
      }
      syncElements(masterRef.current, forceSeek);
      syncMp3(masterRef.current, forceSeek);
      if (ts - lastUi >= UI_UPDATE_MS || forceSeek) {
        lastUi = ts;
        setTimeSec(masterRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, syncElements, syncMp3, pauseAll]);

  const setSpeed = useCallback((next: number) => {
    speedRef.current = next;
    setSpeedState(next);
    for (const el of videoEls.current.values()) el.playbackRate = next;
    if (mp3Ref.current) mp3Ref.current.playbackRate = next;
  }, []);

  const registerRef = useCallback((path: string, el: HTMLVideoElement | null) => {
    if (el) videoEls.current.set(path, el);
    else videoEls.current.delete(path);
  }, []);

  const onDuration = useCallback((path: string, sec: number) => {
    if (Number.isFinite(sec)) setDurations((prev) => (prev[path] === sec ? prev : { ...prev, [path]: sec }));
  }, []);

  // Workspace: load the last one on launch, then auto-save every change.
  useEffect(() => {
    void window.lmplayer.workspace.load().then((saved) => {
      if (saved) setWorkspace(saved);
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => void window.lmplayer.workspace.save(workspace), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [ready, workspace]);

  // Which workspace files are gone from disk. Settings changes do not recheck existence.
  useEffect(() => {
    const paths = filePathsRef.current;
    existsDoneRef.current = false;
    if (paths.length === 0) {
      setMissing((prev) => (prev.size === 0 ? prev : new Set()));
      existsDoneRef.current = true;
      return;
    }
    let cancelled = false;
    void window.lmplayer.exists(paths).then((found) => {
      if (cancelled) return;
      const gone = paths.filter((p) => !found[p]);
      for (const p of gone) uiLog("warn", `missing ${classifyFile(p) ?? "file"}: ${p}`);
      setMissing(new Set(gone));
      existsDoneRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [filePathsKey]);

  useEffect(() => {
    const primary = workspaceRef.current.primaryVideoPath;
    if (primary === null) {
      primaryWarned.current = null;
      return;
    }
    const usable = videos.some((v) => v.path === primary && !v.missing);
    if (!usable && primaryWarned.current !== primary) {
      primaryWarned.current = primary;
      uiLog("warn", `primary ${primary} is missing, falling back to ${reference?.path ?? "no video"}`);
    }
  }, [workspace.primaryVideoPath, missing, videos, reference]);

  // Embedded subtitles are extracted to WebVTT in the main process. A null result is cached
  // there, so a video without captions is only probed once per content hash.
  useEffect(() => {
    if (!ready || !existsDoneRef.current) return;
    for (const videoPath of videoPathsRef.current) {
      if (missing.has(videoPath) || captions[videoPath] !== undefined) continue;
      void runOnce(captionLoads.current, videoPath, () => window.lmplayer.captions(videoPath))
        .then((source) => {
          setCaptions((prev) => ({ ...prev, [videoPath]: source }));
          uiLog(
            "info",
            source === null
              ? `no extractable captions for ${videoPath}`
              : `captions ready for ${videoPath} (${source.codec}, ${source.cueCount} cue(s))`,
          );
        })
        .catch((error: unknown) => {
          uiLog("warn", `caption extraction failed for ${videoPath}`, error);
          setCaptions((prev) => ({ ...prev, [videoPath]: null }));
        });
    }
  }, [ready, videoPathsKey, missing, captions]);

  // One LRC request per path: no retry loop, and a cache write failure cannot fake an error.
  useEffect(() => {
    for (const lrcPath of lrcPathsRef.current) {
      if (missing.has(lrcPath) || lrcsRef.current[lrcPath] !== undefined) continue;
      void runOnce(lrcLoads.current, lrcPath, () => window.lmplayer.loadLrc(lrcPath))
        .then((result) => {
          if (result === null) {
            if (reportedLrcFailures.current.has(lrcPath)) return;
            reportedLrcFailures.current.add(lrcPath);
            showMessage(`${fileNameOf(lrcPath)} could not be read as an LRC file (see log).`, "warn");
            return;
          }
          reportedLrcFailures.current.delete(lrcPath);
          setLrcs((prev) => ({ ...prev, [lrcPath]: result.lrc }));
          if (result.warning) showMessage(`${fileNameOf(lrcPath)} has no choreography cues.`, "warn");
        })
        .catch((error: unknown) => {
          if (reportedLrcFailures.current.has(lrcPath)) return;
          reportedLrcFailures.current.add(lrcPath);
          uiLog("error", `LRC load failed for ${lrcPath}`, error);
          showMessage(`${fileNameOf(lrcPath)} could not be read as an LRC file (see log).`, "warn");
        });
    }
  }, [lrcPathsKey, missing, showMessage]);

  // Re-analyze whenever a video has not yet been aligned against the current MP3s and its manual starts.
  useEffect(() => {
    if (!ready || !existsDoneRef.current) return;
    for (const videoPath of videoPathsRef.current) {
      if (missing.has(videoPath)) continue;
      const current = analysis[videoPath];
      if (current?.running) continue;
      if (analyzable.length === 0) {
        if (current && (current.alignment || current.sig !== null)) setAnalysis((prev) => ({ ...prev, [videoPath]: NO_ANALYSIS }));
        continue;
      }
      const manualStarts = manualStartsFor(videoPath);
      const desiredSig = `${sig}|${JSON.stringify(manualStarts)}`;
      if (current?.sig === desiredSig) continue;
      const startedSig = desiredSig;
      uiLog("info", `analysis queued ${videoPath} with ${analyzable.length} track(s)`);
      setAnalysis((prev) => ({
        ...prev,
        [videoPath]: { ...(prev[videoPath] ?? NO_ANALYSIS), running: { message: "Queued…", fraction: 0 }, error: null },
      }));
      window.lmplayer
        .analyze({ videoPath, fileName: fileNameOf(videoPath), tracks: analyzable, manualStarts })
        .then((result) =>
          setAnalysis((prev) => ({
            ...prev,
            [videoPath]: { sig: startedSig, alignment: result.alignment, report: result.matchReport, running: null, error: null },
          })),
        )
        .catch((error: unknown) => {
          uiLog("error", `analysis failed for ${videoPath}`, error);
          setAnalysis((prev) => ({
            ...prev,
            [videoPath]: { ...(prev[videoPath] ?? NO_ANALYSIS), sig: startedSig, running: null, error: errorText(error) },
          }));
        });
    }
  }, [ready, videoPathsKey, missing, analysis, analyzable, sig, manualStartsFor]);

  useEffect(
    () =>
      window.lmplayer.onProgress((progress) =>
        setAnalysis((prev) => {
          const current = prev[progress.videoPath];
          if (!current?.running) return prev;
          return { ...prev, [progress.videoPath]: { ...current, running: { message: progress.message, fraction: progress.fraction } } };
        }),
      ),
    [],
  );

  // The application menu (macOS) or Help menu (Windows) asks for the About screen.
  useEffect(() => window.lmplayer.onAbout(() => setAboutOpen(true)), []);

  // Dropping a file anywhere must never navigate the window to it.
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  const addFiles = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    const before = workspaceRef.current;
    const result = addPaths(before, paths);
    workspaceRef.current = result.workspace;
    setWorkspace(result.workspace);
    const addedVideos = result.workspace.videos.filter((v) => !before.videos.some((x) => x.path === v.path));
    uiLog("info", `add ${paths.length} file(s): ${result.added} added`);
    for (const video of addedVideos) uiLog("info", `video added ${video.path} with label "${video.label}"`);
    const notes: string[] = [];
    if (result.rejected.length > 0) {
      for (const p of result.rejected) uiLog("warn", `rejected extension: ${p}`);
      notes.push(`Not a supported file: ${result.rejected.map(fileNameOf).join(", ")}. Use videos (MP4, M4V, MOV, …), MP3 or LRC.`);
    }
    if (result.duplicates.length > 0) {
      for (const p of result.duplicates) uiLog("warn", `duplicate file: ${p}`);
      notes.push(`Already in the workspace: ${result.duplicates.map(fileNameOf).join(", ")}.`);
    }
    showMessage(notes.length > 0 ? notes.join(" ") : null, notes.length > 0 ? "warn" : "info");
  }, [showMessage]);

  const dropFiles = useCallback(
    (files: FileList | null) => {
      if (files) addFiles(Array.from(files, (file) => window.lmplayer.pathForFile(file)).filter((p) => p !== ""));
    },
    [addFiles],
  );

  const removeFile = useCallback(
    (filePath: string) => {
      if (reference?.path === filePath) {
        pauseAll();
        setLoop(null);
        masterRef.current = 0;
        setTimeSec(0);
      }
      uiLog("info", `remove file ${filePath}`);
      setWorkspace((prev) => removePath(prev, filePath));
    },
    [reference, pauseAll],
  );

  const replaceWorkspace = useCallback(
    (next: WorkspaceFile) => {
      pauseAll();
      setLoop(null);
      masterRef.current = 0;
      setTimeSec(0);
      setAnalysis({});
      setCaptions({});
      setLrcs({});
      setWorkspace(next);
    },
    [pauseAll],
  );

  const newWorkspace = useCallback(() => {
    const current = workspaceRef.current;
    const hasContent = current.videos.length + current.mp3s.length + current.lrcs.length > 0;
    if (!hasContent || window.confirm("Clear the workspace? (Files on disk are not touched.)")) {
      uiLog("info", "workspace cleared");
      replaceWorkspace(emptyWorkspace());
    }
  }, [replaceWorkspace]);

  const openWorkspace = useCallback(async () => {
    try {
      const opened = await window.lmplayer.workspace.open();
      if (opened) {
        replaceWorkspace(opened.workspace);
        showMessage(`Opened ${fileNameOf(opened.path)}.`);
      }
    } catch (error) {
      showMessage(errorText(error), "error");
    }
  }, [replaceWorkspace, showMessage]);

  const saveCopy = useCallback(async () => {
    const saved = await window.lmplayer.workspace.saveAs(workspace);
    if (saved) showMessage(`Saved ${saved}`);
  }, [workspace, showMessage]);

  const pickFiles = useCallback(async () => addFiles(await window.lmplayer.pickFiles()), [addFiles]);

  const clearCache = useCallback(async () => {
    await window.lmplayer.clearCache();
    setAnalysis({});
    setCaptions({});
    showMessage("Analysis cache cleared; videos will be analyzed and captions re-extracted.");
  }, [showMessage]);

  const setPrimary = useCallback(
    (path: string) => {
      const previous = reference?.path ?? null;
      if (playingRef.current) pauseAll();
      const from = masterRef.current;
      const remapped = remapMasterTime(reference?.alignment ?? null, from, analysis[path]?.alignment ?? null);
      setLoop(null);
      masterRef.current = remapped;
      setTimeSec(remapped);
      setWorkspace((prev) => setPrimaryVideo(prev, path));
      uiLog("info", `primary clock ${previous ?? "none"} -> ${path}: ${from.toFixed(2)} s -> ${remapped.toFixed(2)} s (loop cleared)`);
    },
    [reference, analysis, pauseAll],
  );

  // A new reference changes the meaning of the master clock: seek every element once.
  useEffect(() => {
    const path = reference?.path ?? null;
    const previous = lastReferencePath.current;
    if (previous === path) return;
    lastReferencePath.current = path;
    if (previous !== null) {
      syncElements(masterRef.current, true);
      syncMp3(masterRef.current, true);
    }
  }, [reference?.path, syncElements, syncMp3]);

  const setLabel = useCallback((path: string, label: string) => {
    setWorkspace((prev) => setVideoLabel(prev, path, label));
    uiLog("info", `video label ${path} -> "${label}"`);
  }, []);

  const cycleLabel = useCallback((path: string) => {
    setWorkspace((prev) => {
      const next = cycleVideoLabel(prev, path);
      const label = next.videos.find((v) => v.path === path)?.label ?? "";
      uiLog("info", `video label cycled ${path} -> "${label}"`);
      return next;
    });
  }, []);

  const setVideoSound = useCallback((path: string, audio: { volume?: number; muted?: boolean }) => {
    setWorkspace((prev) => setVideoAudio(prev, path, audio));
    const detail = [audio.volume !== undefined ? `volume ${Math.round(audio.volume * 100)}%` : "", audio.muted !== undefined ? `muted ${audio.muted}` : ""]
      .filter(Boolean)
      .join(", ");
    uiLog("info", `video audio ${path}: ${detail}`);
  }, []);

  const toggleCaptions = useCallback((path: string, on: boolean) => {
    setWorkspace((prev) => setVideoCaptions(prev, path, on));
    uiLog("info", `captions ${on ? "on" : "off"} ${path}`);
  }, []);

  const setMp3Sound = useCallback((audio: { volume?: number; muted?: boolean }) => {
    setWorkspace((prev) => setMp3Audio(prev, audio));
    const detail = [audio.volume !== undefined ? `volume ${Math.round(audio.volume * 100)}%` : "", audio.muted !== undefined ? `muted ${audio.muted}` : ""]
      .filter(Boolean)
      .join(", ");
    uiLog("info", `MP3 audio (shared player): ${detail}`);
  }, []);

  const replaceVideoFile = useCallback(
    async (path: string) => {
      const picked = await window.lmplayer.pickFile("video");
      if (picked === null) return;
      const current = workspaceRef.current;
      if (picked !== path && [...current.videos.map((v) => v.path), ...current.mp3s, ...current.lrcs].includes(picked)) {
        showMessage(`${fileNameOf(picked)} is already in the workspace.`, "warn");
        return;
      }
      if (replaceVideoPath(current, path, picked) === current) return;
      setWorkspace((prev) => replaceVideoPath(prev, path, picked));
      uiLog("info", `video path ${path} -> ${picked} (manual alignments remapped)`);
      showMessage(`Replaced with ${fileNameOf(picked)}.`);
    },
    [showMessage],
  );

  const replaceTrackFilePath = useCallback(
    async (track: Track, kind: "mp3" | "lrc") => {
      const picked = await window.lmplayer.pickFile(kind);
      if (picked === null) return;
      const current = workspaceRef.current;
      if ([...current.videos.map((v) => v.path), ...current.mp3s, ...current.lrcs].includes(picked)) {
        showMessage(`${fileNameOf(picked)} is already in the workspace.`, "warn");
        return;
      }
      const next = replaceTrackFile(current, track, kind, picked);
      if (next === current) return;
      setWorkspace(next);
      uiLog("info", `track ${track.key}: ${kind} path -> ${picked} (identity preserved)`);
      showMessage(`Set ${kind.toUpperCase()} for ${track.label} to ${fileNameOf(picked)}.`);
    },
    [showMessage],
  );

  const removeOneTrack = useCallback(
    (track: Track) => {
      setWorkspace((prev) => removeTrack(prev, track));
      uiLog("info", `remove track ${track.key} (MP3 + LRC + settings + alignments)`);
      showMessage(`Removed track ${track.label}.`);
    },
    [showMessage],
  );

  const removeEveryTrack = useCallback(() => {
    if (!window.confirm("Remove all MP3s and LRCs? Videos and their alignments are kept.")) return;
    setWorkspace((prev) => removeAllTracks(prev));
    uiLog("info", "removed all tracks");
    showMessage("All tracks removed. Videos are kept.");
  }, [showMessage]);

  const openAlignmentEditor = useCallback(
    (track: Track) => {
      pauseAll();
      setAlignmentEditorKey(track.key);
    },
    [pauseAll],
  );

  /**
   * Save the alignment editor: each edited lane is reanalyzed in a window around the chosen
   * start. A confident match may nudge the start; otherwise the user's setting is kept.
   */
  const saveAlignmentEdits = useCallback(
    async (track: Track, edits: AlignmentEdit[]) => {
      if (!track.mp3Path) return;
      let next = workspaceRef.current;
      const notes: string[] = [];
      for (const edit of edits) {
        const name = fileNameOf(edit.videoPath);
        if (edit.startSec === null) {
          next = removeManualAlignment(next, edit.videoPath, track.key);
          notes.push(`${name}: automatic alignment restored`);
          uiLog("info", `guided alignment reset ${name} / ${track.key}`);
          continue;
        }
        // Other videos that already know this track give the guided matcher a fallback probe
        // for when the release MP3 does not match the edited video's audio. Earlier edits in
        // this save already went into `next`, so they are usable references too.
        const fallbackVideos = videos
          .filter((v) => !v.missing && v.path !== edit.videoPath)
          .flatMap((v) => {
            const manual = next.manualAlignments.find((m) => m.videoPath === v.path && m.trackKey === track.key);
            const startSec = manual?.startSec ?? v.alignment?.tracks.find((t) => t.trackKey === track.key)?.videoStartSec;
            return startSec === undefined ? [] : [{ videoPath: v.path, startSec }];
          });
        try {
          const result = await window.lmplayer.alignTrack({
            videoPath: edit.videoPath,
            mp3Path: track.mp3Path,
            startSec: edit.startSec,
            fallbackVideos,
          });
          next = setManualAlignment(next, {
            videoPath: edit.videoPath,
            trackKey: track.key,
            startSec: result.startSec,
            method: result.method,
            confidence: result.confidence,
          });
          const delta = result.startSec - edit.startSec;
          const via = result.referenceVideoPath ? ` via ${fileNameOf(result.referenceVideoPath)}` : "";
          notes.push(
            result.matched
              ? `${name}: nudged ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} s to ${clockText(result.startSec)}${via}`
              : `${name}: no audio match — using ${clockText(result.startSec)}`,
          );
          uiLog("info", `guided alignment stored ${name} / ${track.key} at ${result.startSec.toFixed(2)} s`);
        } catch (error) {
          // Guided analysis is a refinement, not a prerequisite: keep the user's exact setting.
          next = setManualAlignment(next, {
            videoPath: edit.videoPath,
            trackKey: track.key,
            startSec: edit.startSec,
            method: "manual",
            confidence: null,
          });
          notes.push(`${name}: using your setting (${errorText(error)})`);
          uiLog("warn", `guided alignment failed for ${name} / ${track.key}`, error);
        }
      }
      workspaceRef.current = next;
      setWorkspace(next);
      setAlignmentEditorKey(null);
      showMessage(notes.join(" · "));
    },
    [videos, showMessage],
  );

  // Choreography tile: follows the reference's alignment, or previews a track when not synced.
  const synced = isAligned(refAlignment);
  const refTarget = targetForTile(refAlignment, refAlignment, timeSec, true);
  const refAlignTrack = refAlignment && refTarget.trackKey ? refAlignment.tracks.find((t) => t.trackKey === refTarget.trackKey) : undefined;
  const previewTrack = tracks.find((t) => t.key === previewKey && t.lrcPath) ?? tracks.find((t) => t.lrcPath) ?? null;
  const activeTrack = synced ? (tracks.find((t) => t.key === refTarget.trackKey) ?? null) : previewTrack;
  const jumpableTrackKeys = useMemo(() => new Set(refAlignment?.tracks.map((t) => t.trackKey) ?? []), [refAlignment]);
  const jumpToTrack = useCallback(
    (track: Track) => {
      const aligned = refAlignment?.tracks.find((t) => t.trackKey === track.key);
      if (aligned) seek(aligned.videoStartSec);
    },
    [refAlignment, seek],
  );
  const handleTrackClick = useCallback(
    (track: Track) => {
      if (track.key === activeTrack?.key) {
        openAlignmentEditor(track);
        return;
      }
      // A track with no start yet cannot be jumped to; go straight to correcting it.
      if (jumpableTrackKeys.has(track.key)) jumpToTrack(track);
      else openAlignmentEditor(track);
    },
    [activeTrack, jumpableTrackKeys, jumpToTrack, openAlignmentEditor],
  );
  const mp3Time = synced ? refTarget.mp3TimeSec : playableCount > 0 ? timeSec : null;
  const activeLrc = activeTrack?.lrcPath ? lrcs[activeTrack.lrcPath] : undefined;
  const cues = useMemo<LrcCue[]>(() => activeLrc?.cues ?? [], [activeLrc]);
  let activeIndex = -1;
  if (mp3Time !== null) {
    for (let i = 0; i < cues.length; i++) if (cues[i].timeSec <= mp3Time) activeIndex = i;
  }

  const masterTimeForMp3 = useCallback(
    (t: number) => (refAlignTrack ? refAlignTrack.videoStartSec + (t - refAlignTrack.mp3StartSec) : t),
    [refAlignTrack],
  );

  const toggleLoop = useCallback(() => {
    if (loopRef.current) {
      setLoop(null);
      return;
    }
    if (cues.length === 0) return;
    const index = Math.max(0, activeIndex);
    const start = cues[index].timeSec;
    const end = cues[index + 1]?.timeSec ?? start + 8;
    setLoop({ startSec: masterTimeForMp3(start), endSec: masterTimeForMp3(end), cueIndex: index, trackKey: activeTrack?.key ?? null });
  }, [cues, activeIndex, masterTimeForMp3, activeTrack]);

  const sortedAlignTracks = useMemo(
    () => (refAlignment ? [...refAlignment.tracks].sort((a, b) => a.videoStartSec - b.videoStartSec) : []),
    [refAlignment],
  );

  const nextTrack = useCallback(() => {
    const next = sortedAlignTracks.find((t) => t.videoStartSec > masterRef.current + 0.5);
    if (next) seek(next.videoStartSec);
  }, [sortedAlignTracks, seek]);

  const prevTrack = useCallback(() => {
    const current = refAlignment ? findCurrentTrack(refAlignment, masterRef.current) : null;
    if (current && masterRef.current - current.videoStartSec > 3) {
      seek(current.videoStartSec);
      return;
    }
    const before = sortedAlignTracks.filter((t) => t.videoStartSec < (current?.videoStartSec ?? masterRef.current));
    seek(before.length > 0 ? before[before.length - 1].videoStartSec : 0);
  }, [refAlignment, sortedAlignTracks, seek]);

  // MP3 layer: one player and one volume setting, swapping to the active track's file.
  const mp3Track = synced && refTarget.trackKey ? (tracks.find((t) => t.key === refTarget.trackKey) ?? null) : null;
  const mp3Path = mp3Track?.mp3Path !== null && mp3Track?.mp3Path !== undefined && !missing.has(mp3Track.mp3Path) ? mp3Track.mp3Path : null;
  const { volume: mp3Volume, muted: mp3Muted } = workspace.mp3Audio;
  mp3InfoRef.current = { trackKey: mp3Track?.key ?? null, mp3Path };

  useEffect(() => {
    const el = mp3Ref.current;
    if (el === null) return;
    if (mp3Path === null) {
      if (!el.paused) el.pause();
      el.removeAttribute("src");
      el.removeAttribute("data-path");
      el.load();
      return;
    }
    if (el.dataset.path === mp3Path) return;
    el.dataset.path = mp3Path;
    el.src = `lmplayer://local/${encodeURIComponent(mp3Path)}`;
    el.load();
    mp3PlayFailed.current.clear();
    uiLog("info", `MP3 layer source ${mp3Path}`);
  }, [mp3Path]);

  useEffect(() => {
    const el = mp3Ref.current;
    if (el === null) return;
    el.volume = mp3Volume;
    el.muted = mp3Muted;
  }, [mp3Volume, mp3Muted]);

  useEffect(() => {
    if (!mp3Track) return;
    const reason = !synced
      ? "reference video is not aligned"
      : mp3Track.mp3Path === null
        ? "track has no MP3"
        : missing.has(mp3Track.mp3Path)
          ? "MP3 is missing"
          : null;
    if (reason === null) {
      mp3IdleWarned.current.delete(mp3Track.key);
      return;
    }
    if (mp3IdleWarned.current.has(mp3Track.key)) return;
    mp3IdleWarned.current.add(mp3Track.key);
    uiLog("warn", `MP3 layer idle for ${mp3Track.key}: ${reason}`);
  }, [mp3Track, synced, missing]);

  const mp3Toggle: Mp3ToggleState = {
    available: mp3Track !== null && mp3Path !== null && synced,
    muted: mp3Muted,
    title: mp3Track === null
      ? "No active track to play MP3 audio for"
      : !synced
        ? "The reference video is not aligned, so the MP3 layer is idle"
        : mp3Path === null
          ? "No playable MP3 for this track (see log)"
          : mp3Muted
            ? "Unmute the MP3 layer"
            : "Mute the MP3 layer",
    onToggle: () => setMp3Sound({ muted: !mp3Muted }),
  };

  const columns: VideoColumn[] = videos
    .filter((v) => !v.missing)
    .map((v) => ({
      path: v.path,
      label: v.label,
      fileName: v.fileName,
      report: v.analysis?.report ?? null,
      running: !!v.analysis?.running,
    }));

  const editorTrack = alignmentEditorKey ? (tracks.find((t) => t.key === alignmentEditorKey) ?? null) : null;
  const editorVideos: AlignmentEditorVideo[] = videos
    .filter((v) => !v.missing)
    .map((v) => ({
      path: v.path,
      fileName: v.fileName,
      durationSec: durations[v.path] || v.alignment?.video.durationSec || 0,
      alignment: v.alignment,
    }));

  // Detached files are linked from the choreography menu: LRC → MP3 or MP3 → LRC.
  const unpairedMp3s = useMemo(
    () => orderedTracks.filter((t) => t.mp3Path !== null && t.lrcPath === null && !missing.has(t.mp3Path)),
    [orderedTracks, missing],
  );
  const unpairedLrcs = useMemo(() => orderedTracks.filter((t) => t.lrcPath !== null && t.mp3Path === null), [orderedTracks]);
  const linkTracks = useCallback(
    (track: Track, candidate: Track) => {
      const lrcPath = track.lrcPath ?? candidate.lrcPath;
      const mp3Path = track.mp3Path ?? candidate.mp3Path;
      if (lrcPath === null || mp3Path === null) return;
      setWorkspace((prev) => setTrackPair(prev, lrcPath, mp3Path));
      uiLog("info", `linked ${mp3Path} to ${lrcPath}`);
      showMessage(`Linked ${fileNameOf(mp3Path)} to ${fileNameOf(lrcPath)}.`);
    },
    [showMessage],
  );

  const labelVideo = labelModalPath ? (videos.find((v) => v.path === labelModalPath) ?? null) : null;
  const isEmpty = videos.length === 0 && tracks.length === 0;
  const showChoreography = !isEmpty;
  const videoColumns = Math.max(1, Math.min(videos.length, 2));

  return (
    <div
      className={`app${dragging ? " dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        dropFiles(e.dataTransfer.files);
      }}
    >
      <header className="topbar">
        <img className="logo" src="./logo.svg" alt="" />
        <h1>Les Mills Player</h1>
        <button className="primary" onClick={() => void pickFiles()}>
          Add files…
        </button>
        <span className="hint">Videos, MP3s and LRC files — or drop them anywhere</span>
        <span className="spacer" />
        <button onClick={newWorkspace}>New</button>
        <button onClick={() => void openWorkspace()}>Open…</button>
        <button onClick={() => void saveCopy()}>Save copy…</button>
        <DropdownMenu label="⋯" title="More actions" align="end" className="menu-trigger topbar-menu">
          <MenuItem onSelect={() => void clearCache()} title="Forget all analysis results">
            Clear cache
          </MenuItem>
          <MenuItem onSelect={() => setAboutOpen(true)}>About</MenuItem>
          <MenuSeparator />
          <MenuItem
            onSelect={() => {
              void window.lmplayer.openExternal(WIKI_URL).catch((error: unknown) => {
                uiLog("warn", "could not open the wiki", error);
                showMessage("Could not open the wiki in your browser (see log).", "warn");
              });
            }}
            title={WIKI_URL}
          >
            Help (opens the wiki)
          </MenuItem>
        </DropdownMenu>
      </header>
      {message && (
        <div className="message" onClick={() => setMessage(null)} title="Click to dismiss">
          {message}
        </div>
      )}
      <main
        className={`workspace${showChoreography ? " with-choreography" : ""}`}
        style={{ ["--video-cols" as string]: videoColumns }}
      >
        {isEmpty && (
          <div className="empty">
            <h2>Drop files here</h2>
            <p>
              Videos ({VIDEO_EXTENSIONS.slice(0, 4).join(" ")} …) play right away. Add the class's MP3s to align them, and LRC files for the
              choreography text. Files can arrive in any order — videos are re-aligned as soon as the context is there.
            </p>
            <button className="primary" onClick={() => void pickFiles()}>
              Add files…
            </button>
          </div>
        )}
        <div className="video-grid">
          {videos.map((v) => {
            const target = targetForTile(refAlignment, v.alignment, timeSec, v === reference);
            const trackAlignment = v.alignment?.tracks.find((t) => t.trackKey === target.trackKey);
            return (
              <VideoTile
                key={v.path}
                path={v.path}
                fileName={v.fileName}
                label={v.label}
                missing={v.missing}
                isReference={v === reference}
                volume={v.volume ?? 1}
                muted={v.muted ?? false}
                captions={v.captions ?? false}
                caption={captions[v.path] ?? null}
                analysis={v.analysis}
                synced={target.synced}
                confidence={trackAlignment?.confidence ?? null}
                manual={trackAlignment?.manual === true}
                missingTrack={target.synced && target.trackKey !== null && target.targetSec === null}
                report={v.analysis?.report ?? null}
                registerRef={registerRef}
                onDuration={onDuration}
                onCycleLabel={cycleLabel}
                onSetLabel={setLabel}
                onOpenLabelModal={setLabelModalPath}
                onSetPrimary={setPrimary}
                onAudio={setVideoSound}
                onCaptions={toggleCaptions}
                onSetFilePath={(path) => void replaceVideoFile(path)}
                onRemove={removeFile}
              />
            );
          })}
        </div>
        {showChoreography && (
          <ChoreographyTile
            title={activeTrack ? `${synced ? "" : "Preview: "}${activeTrack.label}` : "Choreography"}
            notSyncedNote={!synced && playableCount > 0 ? "not synced – follows video time" : null}
            cues={cues}
            activeIndex={activeIndex}
            loopIndex={loop && loop.trackKey === (activeTrack?.key ?? null) ? loop.cueIndex : null}
            onCueClick={(cue) => seek(masterTimeForMp3(cue.timeSec))}
            tracks={orderedTracks}
            missing={missing}
            videos={columns}
            activeKey={activeTrack?.key ?? null}
            previewKey={previewTrack?.key ?? null}
            onPreviewKey={setPreviewKey}
            onRemoveFile={removeFile}
            onTrackClick={handleTrackClick}
            mp3Toggle={mp3Toggle}
            mp3Menu={
              <Mp3Menu
                tracks={orderedTracks}
                missing={missing}
                activeKey={mp3Track?.key ?? null}
                jumpableKeys={jumpableTrackKeys}
                onJumpToTrack={jumpToTrack}
                onFixAlignment={openAlignmentEditor}
                audio={workspace.mp3Audio}
                onSetAudio={setMp3Sound}
                unpairedMp3s={unpairedMp3s}
                unpairedLrcs={unpairedLrcs}
                onLink={linkTracks}
                onReplaceFile={(track, kind) => void replaceTrackFilePath(track, kind)}
                onRemoveTrack={removeOneTrack}
                onRemoveAll={removeEveryTrack}
              />
            }
          />
        )}
      </main>
      <audio ref={mp3Ref} preload="auto" hidden />
      {editorTrack && editorTrack.mp3Path && (
        <AlignmentEditor
          track={editorTrack}
          videos={editorVideos}
          manualAlignments={workspace.manualAlignments}
          onClose={() => setAlignmentEditorKey(null)}
          onSave={(edits) => saveAlignmentEdits(editorTrack, edits)}
        />
      )}
      {labelVideo && (
        <LabelModal
          label={labelVideo.label}
          onClose={() => setLabelModalPath(null)}
          onSave={(label) => {
            setLabel(labelVideo.path, label);
            setLabelModalPath(null);
          }}
        />
      )}
      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}
      <TransportBar
        playing={playing}
        disabled={playableCount === 0}
        timeSec={timeSec}
        durationSec={durationSec}
        speed={speed}
        trackLabel={synced ? (activeTrack?.label ?? null) : null}
        loopActive={loop !== null}
        canSkipTracks={synced}
        onTogglePlay={togglePlay}
        onSkip={(delta) => seek(masterRef.current + delta)}
        onSetSpeed={setSpeed}
        onNextTrack={nextTrack}
        onPrevTrack={prevTrack}
        onToggleLoop={toggleLoop}
        onSeek={seek}
      />
    </div>
  );
}
