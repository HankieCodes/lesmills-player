import { classifyFile, stemOf } from "./files";
import { normalizeTrackKey, trackKeyOf } from "./tracks";
import { VIDEO_LABELS } from "./types";
import type {
  AlignmentMethod,
  ManualAlignment,
  Mp3AudioSettings,
  Track,
  TrackIdentity,
  TrackPair,
  VideoEntry,
  WorkspaceFile,
} from "./types";

const MAX_LABEL_LENGTH = 80;

/** The MP3 layer starts silent so opening a workspace never surprises the user. */
export const DEFAULT_MP3_AUDIO: Mp3AudioSettings = { volume: 0.8, muted: true };

export function emptyWorkspace(): WorkspaceFile {
  return {
    version: 3,
    primaryVideoPath: null,
    videos: [],
    mp3s: [],
    lrcs: [],
    trackPairs: [],
    trackIdentities: [],
    mp3Audio: { ...DEFAULT_MP3_AUDIO },
    manualAlignments: [],
  };
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string"))] : [];
}

/** Trim, collapse inner whitespace and cap the length of a video label. */
export function cleanVideoLabel(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL_LENGTH);
}

/** True when the text is one of the preset labels, ignoring case and surrounding space. */
export function isPresetLabel(label: string): boolean {
  const clean = cleanVideoLabel(label).toLowerCase();
  return VIDEO_LABELS.some((preset) => preset.toLowerCase() === clean);
}

/**
 * The label for the next video: rotate through the presets from the count-based position,
 * preferring one the workspace does not already use. When both are in use a duplicate is
 * allowed (labels are display-only and can be edited at any time).
 */
export function nextVideoLabel(videos: VideoEntry[]): string {
  const start = videos.length % VIDEO_LABELS.length;
  for (let offset = 0; offset < VIDEO_LABELS.length; offset++) {
    const candidate = VIDEO_LABELS[(start + offset) % VIDEO_LABELS.length];
    if (!videos.some((video) => cleanVideoLabel(video.label).toLowerCase() === candidate.toLowerCase())) return candidate;
  }
  return VIDEO_LABELS[start];
}

function identityKey(workspace: WorkspaceFile, filePath: string): string {
  return workspace.trackIdentities.find((identity) => identity.path === filePath)?.key ?? trackKeyOf(filePath);
}

/** Validate the optional manual pairings of an untrusted workspace file; one MP3 and one LRC each. */
function trackPairs(value: unknown): TrackPair[] {
  if (!Array.isArray(value)) return [];
  const out: TrackPair[] = [];
  const seenMp3 = new Set<string>();
  const seenLrc = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { mp3Path, lrcPath } = entry as Record<string, unknown>;
    if (typeof mp3Path !== "string" || typeof lrcPath !== "string") continue;
    if (seenMp3.has(mp3Path) || seenLrc.has(lrcPath)) continue;
    seenMp3.add(mp3Path);
    seenLrc.add(lrcPath);
    out.push({ mp3Path, lrcPath });
  }
  return out;
}

/** Track identities survive "Set File Path"; each one must still name a file in the workspace. */
function trackIdentities(value: unknown, knownPaths: Set<string>): TrackIdentity[] {
  if (!Array.isArray(value)) return [];
  const out: TrackIdentity[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const raw = entry as Record<string, unknown>;
    if (typeof raw.path !== "string" || seen.has(raw.path) || !knownPaths.has(raw.path)) continue;
    const key = typeof raw.key === "string" ? normalizeTrackKey(raw.key) : "";
    if (key.length === 0) continue;
    seen.add(raw.path);
    const label = typeof raw.label === "string" && cleanVideoLabel(raw.label).length > 0 ? cleanVideoLabel(raw.label) : stemOf(raw.path);
    out.push({ path: raw.path, key, label });
  }
  return out;
}

const METHODS: AlignmentMethod[] = ["chromaprint", "cross-correlation", "manual"];

/** Validate the optional manual alignments of an untrusted workspace file. */
function manualAlignments(value: unknown): ManualAlignment[] {
  if (!Array.isArray(value)) return [];
  const out: ManualAlignment[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const raw = entry as Record<string, unknown>;
    const { videoPath, trackKey, startSec } = raw;
    if (typeof videoPath !== "string" || typeof trackKey !== "string") continue;
    if (typeof startSec !== "number" || !Number.isFinite(startSec) || startSec < 0) continue;
    const key = `${videoPath}\u0000${trackKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const method = METHODS.includes(raw.method as AlignmentMethod) ? (raw.method as AlignmentMethod) : "manual";
    const confidence = typeof raw.confidence === "number" && Number.isFinite(raw.confidence) ? raw.confidence : null;
    out.push({ videoPath, trackKey, startSec, method, confidence });
  }
  return out;
}

function clampVolume(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(1, Math.max(0, value));
}

/** Validate the single shared MP3 player's settings from an untrusted workspace file. */
function mp3Audio(value: unknown): Mp3AudioSettings {
  const raw = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    volume: clampVolume(raw.volume) ?? DEFAULT_MP3_AUDIO.volume,
    muted: typeof raw.muted === "boolean" ? raw.muted : DEFAULT_MP3_AUDIO.muted,
  };
}

/** Validate untrusted JSON (a workspace file from disk); null if it is not a v3 workspace. */
export function parseWorkspace(value: unknown): WorkspaceFile | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  // Only v3 is accepted. There is deliberately no migration: the app is unused, so an older
  // file is discarded and the next auto-save writes a fresh v3 workspace.
  if (raw.version !== 3) return null;

  const videos: VideoEntry[] = [];
  if (Array.isArray(raw.videos)) {
    for (const v of raw.videos) {
      const entry = v as Record<string, unknown> | null;
      if (typeof entry?.path !== "string" || videos.some((x) => x.path === entry.path)) continue;
      const label = typeof entry.label === "string" ? cleanVideoLabel(entry.label) : "";
      const video: VideoEntry = { path: entry.path, label: label.length > 0 ? label : nextVideoLabel(videos) };
      const volume = clampVolume(entry.volume);
      if (volume !== undefined) video.volume = volume;
      if (typeof entry.muted === "boolean") video.muted = entry.muted;
      if (typeof entry.captions === "boolean") video.captions = entry.captions;
      videos.push(video);
    }
  }

  const mp3s = strings(raw.mp3s);
  const lrcs = strings(raw.lrcs);
  const knownPaths = new Set([...videos.map((v) => v.path), ...mp3s, ...lrcs]);
  const identities = trackIdentities(raw.trackIdentities, knownPaths);
  const primary = typeof raw.primaryVideoPath === "string" && videos.some((v) => v.path === raw.primaryVideoPath) ? raw.primaryVideoPath : null;

  return {
    version: 3,
    primaryVideoPath: primary,
    videos,
    mp3s,
    lrcs,
    trackPairs: trackPairs(raw.trackPairs),
    trackIdentities: identities,
    mp3Audio: mp3Audio(raw.mp3Audio),
    manualAlignments: manualAlignments(raw.manualAlignments),
  };
}

export interface AddResult {
  workspace: WorkspaceFile;
  added: number;
  duplicates: string[];
  rejected: string[];
}

/** Sort paths into the workspace by extension; each video gets the next rotating label. Never mutates. */
export function addPaths(workspace: WorkspaceFile, paths: string[]): AddResult {
  const next: WorkspaceFile = {
    ...workspace,
    videos: [...workspace.videos],
    mp3s: [...workspace.mp3s],
    lrcs: [...workspace.lrcs],
    trackPairs: [...workspace.trackPairs],
    trackIdentities: [...workspace.trackIdentities],
    manualAlignments: [...workspace.manualAlignments],
  };
  const duplicates: string[] = [];
  const rejected: string[] = [];
  let added = 0;
  for (const filePath of paths) {
    const kind = classifyFile(filePath);
    if (kind === null) {
      rejected.push(filePath);
    } else if (kind === "video") {
      if (next.videos.some((v) => v.path === filePath)) duplicates.push(filePath);
      else {
        next.videos.push({ path: filePath, label: nextVideoLabel(next.videos), muted: next.videos.length > 0 });
        added++;
      }
    } else {
      const list = kind === "mp3" ? next.mp3s : next.lrcs;
      if (list.includes(filePath)) duplicates.push(filePath);
      else {
        list.push(filePath);
        added++;
      }
    }
  }
  return { workspace: next, added, duplicates, rejected };
}

export function setVideoLabel(workspace: WorkspaceFile, filePath: string, label: string): WorkspaceFile {
  const clean = cleanVideoLabel(label);
  if (clean.length === 0) return workspace;
  return { ...workspace, videos: workspace.videos.map((v) => (v.path === filePath ? { ...v, label: clean } : v)) };
}

/** Cycle the badge: a preset moves to the next preset, custom text returns to Self. */
export function cycleVideoLabel(workspace: WorkspaceFile, filePath: string): WorkspaceFile {
  const video = workspace.videos.find((v) => v.path === filePath);
  if (!video) return workspace;
  const index = VIDEO_LABELS.findIndex((preset) => preset.toLowerCase() === cleanVideoLabel(video.label).toLowerCase());
  const label = index >= 0 ? VIDEO_LABELS[(index + 1) % VIDEO_LABELS.length] : VIDEO_LABELS[0];
  return setVideoLabel(workspace, filePath, label);
}

export function setPrimaryVideo(workspace: WorkspaceFile, filePath: string): WorkspaceFile {
  return workspace.videos.some((v) => v.path === filePath) ? { ...workspace, primaryVideoPath: filePath } : workspace;
}

export function setVideoAudio(workspace: WorkspaceFile, filePath: string, audio: { volume?: number; muted?: boolean }): WorkspaceFile {
  const volume = clampVolume(audio.volume);
  return {
    ...workspace,
    videos: workspace.videos.map((v) => {
      if (v.path !== filePath) return v;
      const next = { ...v };
      if (volume !== undefined) next.volume = volume;
      if (audio.muted !== undefined) next.muted = audio.muted;
      return next;
    }),
  };
}

export function setVideoCaptions(workspace: WorkspaceFile, filePath: string, on: boolean): WorkspaceFile {
  return { ...workspace, videos: workspace.videos.map((v) => (v.path === filePath ? { ...v, captions: on } : v)) };
}

/** Change the one shared MP3 player's volume/mute; independent of the active track. */
export function setMp3Audio(workspace: WorkspaceFile, audio: { volume?: number; muted?: boolean }): WorkspaceFile {
  return {
    ...workspace,
    mp3Audio: {
      volume: clampVolume(audio.volume) ?? workspace.mp3Audio.volume,
      muted: audio.muted ?? workspace.mp3Audio.muted,
    },
  };
}

/** Remove files; manual alignments for removed videos and for MP3s that are gone go with them. */
export function removePaths(workspace: WorkspaceFile, filePaths: string[]): WorkspaceFile {
  const removed = new Set(filePaths);
  const mp3s = workspace.mp3s.filter((p) => !removed.has(p));
  const remainingTrackKeys = new Set(mp3s.map((mp3Path) => identityKey(workspace, mp3Path)));
  const trackIdentities = workspace.trackIdentities.filter((identity) => !removed.has(identity.path));
  return {
    ...workspace,
    primaryVideoPath: workspace.primaryVideoPath !== null && removed.has(workspace.primaryVideoPath) ? null : workspace.primaryVideoPath,
    videos: workspace.videos.filter((v) => !removed.has(v.path)),
    mp3s,
    lrcs: workspace.lrcs.filter((p) => !removed.has(p)),
    trackPairs: workspace.trackPairs.filter((pair) => !removed.has(pair.mp3Path) && !removed.has(pair.lrcPath)),
    trackIdentities,
    manualAlignments: workspace.manualAlignments.filter(
      (m) => !removed.has(m.videoPath) && remainingTrackKeys.has(m.trackKey),
    ),
  };
}

/** Remove one file; kept as the single-file form of removePaths. */
export function removePath(workspace: WorkspaceFile, filePath: string): WorkspaceFile {
  return removePaths(workspace, [filePath]);
}

/** Remove a whole track: its MP3 and LRC, its settings, identity, pairs and manual starts. */
export function removeTrack(workspace: WorkspaceFile, track: Track): WorkspaceFile {
  const removed = new Set([track.mp3Path, track.lrcPath].filter((p): p is string => p !== null));
  return {
    ...workspace,
    mp3s: workspace.mp3s.filter((p) => !removed.has(p)),
    lrcs: workspace.lrcs.filter((p) => !removed.has(p)),
    trackPairs: workspace.trackPairs.filter((pair) => !removed.has(pair.mp3Path) && !removed.has(pair.lrcPath)),
    trackIdentities: workspace.trackIdentities.filter((identity) => identity.key !== track.key && !removed.has(identity.path)),
    manualAlignments: workspace.manualAlignments.filter((m) => m.trackKey !== track.key),
  };
}

/** Remove every MP3 and LRC (their pairs, identities, settings and manual starts); videos stay. */
export function removeAllTracks(workspace: WorkspaceFile): WorkspaceFile {
  return {
    ...workspace,
    mp3s: [],
    lrcs: [],
    trackPairs: [],
    trackIdentities: [],
    manualAlignments: [],
  };
}

/** Point a video at a new file, remapping the primary clock and its manual alignments. */
export function replaceVideoPath(workspace: WorkspaceFile, oldPath: string, newPath: string): WorkspaceFile {
  if (oldPath === newPath) return workspace;
  if (workspace.videos.some((v) => v.path === newPath)) return workspace;
  return {
    ...workspace,
    primaryVideoPath: workspace.primaryVideoPath === oldPath ? newPath : workspace.primaryVideoPath,
    videos: workspace.videos.map((v) => (v.path === oldPath ? { ...v, path: newPath } : v)),
    manualAlignments: workspace.manualAlignments.map((m) => (m.videoPath === oldPath ? { ...m, videoPath: newPath } : m)),
  };
}

/**
 * Swap one track file (MP3 or LRC) for another path, keeping the track's key, label, pairs,
 * settings and manual alignments. Rejects a path already in the workspace (the caller warns).
 */
export function replaceTrackFile(workspace: WorkspaceFile, track: Track, kind: "mp3" | "lrc", newPath: string): WorkspaceFile {
  const oldPath = kind === "mp3" ? track.mp3Path : track.lrcPath;
  if (oldPath === newPath) return workspace;
  if ([...workspace.videos.map((v) => v.path), ...workspace.mp3s, ...workspace.lrcs].includes(newPath)) return workspace;
  const list = kind === "mp3" ? workspace.mp3s : workspace.lrcs;
  const swapped = oldPath === null ? [...list, newPath] : list.map((p) => (p === oldPath ? newPath : p));
  const identity: TrackIdentity = { path: newPath, key: track.key, label: track.label };
  const identities = workspace.trackIdentities.filter((i) => i.path !== oldPath && i.path !== newPath);
  return {
    ...workspace,
    mp3s: kind === "mp3" ? swapped : workspace.mp3s,
    lrcs: kind === "lrc" ? swapped : workspace.lrcs,
    trackPairs: workspace.trackPairs.map((pair) =>
      kind === "mp3" && pair.mp3Path === oldPath
        ? { ...pair, mp3Path: newPath }
        : kind === "lrc" && pair.lrcPath === oldPath
          ? { ...pair, lrcPath: newPath }
          : pair,
    ),
    trackIdentities: [...identities, identity],
  };
}

/** Associate an LRC with an MP3 regardless of file name; both files move out of any earlier pairing. */
export function setTrackPair(workspace: WorkspaceFile, lrcPath: string, mp3Path: string): WorkspaceFile {
  const rest = workspace.trackPairs.filter((pair) => pair.lrcPath !== lrcPath && pair.mp3Path !== mp3Path);
  return { ...workspace, trackPairs: [...rest, { mp3Path, lrcPath }] };
}

/** Insert or replace the manual alignment for one (video, track). */
export function setManualAlignment(workspace: WorkspaceFile, alignment: ManualAlignment): WorkspaceFile {
  const rest = workspace.manualAlignments.filter((m) => m.videoPath !== alignment.videoPath || m.trackKey !== alignment.trackKey);
  return { ...workspace, manualAlignments: [...rest, alignment] };
}

/** Drop the manual alignment for one (video, track), returning it to automatic analysis. */
export function removeManualAlignment(workspace: WorkspaceFile, videoPath: string, trackKey: string): WorkspaceFile {
  return {
    ...workspace,
    manualAlignments: workspace.manualAlignments.filter((m) => m.videoPath !== videoPath || m.trackKey !== trackKey),
  };
}
