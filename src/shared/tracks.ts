import { stemOf } from "./files";
import type { Alignment, Track, TrackIdentity, TrackPair } from "./types";

/** Normalization shared by track keys read from a file name and from a saved identity. */
export function normalizeTrackKey(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function trackKeyOf(filePath: string): string {
  return normalizeTrackKey(stemOf(filePath));
}

interface TrackSeed {
  label: string;
  mp3Path: string | null;
  lrcPath: string | null;
}

/**
 * Pair MP3 and LRC files into tracks by identical file name stem (case-insensitive), with
 * manual pairs taking precedence so files with unrelated names can be combined.
 * A track exists as soon as either file is present. File names never determine a track's
 * order or its placement in a video.
 *
 * `identities` keeps a track's key and label when its file path was swapped for a differently
 * named one ("Set File Path"), so its manual alignments and settings still find it.
 */
export function buildTracks(
  mp3Paths: string[],
  lrcPaths: string[],
  pairs: TrackPair[] = [],
  identities: TrackIdentity[] = [],
): Track[] {
  const mp3Set = new Set(mp3Paths);
  const lrcSet = new Set(lrcPaths);
  const identityOf = new Map(identities.map((identity) => [identity.path, identity]));
  const identityFor = (filePath: string): TrackIdentity | undefined => identityOf.get(filePath);
  const keyOf = (filePath: string): string => identityFor(filePath)?.key ?? trackKeyOf(filePath);
  const labelOf = (filePath: string): string => identityFor(filePath)?.label ?? stemOf(filePath);

  const pairedMp3s = new Set<string>();
  const pairedLrcs = new Set<string>();
  const byKey = new Map<string, TrackSeed>();
  const upsert = (filePath: string, field: "mp3Path" | "lrcPath") => {
    const key = keyOf(filePath);
    const existing = byKey.get(key);
    if (existing) {
      existing[field] ??= filePath;
      return;
    }
    byKey.set(key, { label: labelOf(filePath), mp3Path: null, lrcPath: null, [field]: filePath });
  };

  // Manual pairs first: they keep the LRC's identity (or the MP3's when the LRC has none), and
  // take both files out of the natural pairing below.
  for (const pair of pairs) {
    if (!mp3Set.has(pair.mp3Path) || !lrcSet.has(pair.lrcPath)) continue;
    if (pairedMp3s.has(pair.mp3Path) || pairedLrcs.has(pair.lrcPath)) continue;
    const key = identityFor(pair.lrcPath)?.key ?? identityFor(pair.mp3Path)?.key ?? trackKeyOf(pair.lrcPath);
    const label = identityFor(pair.lrcPath)?.label ?? identityFor(pair.mp3Path)?.label ?? stemOf(pair.lrcPath);
    if (byKey.has(key)) continue;
    pairedMp3s.add(pair.mp3Path);
    pairedLrcs.add(pair.lrcPath);
    byKey.set(key, { label, mp3Path: pair.mp3Path, lrcPath: pair.lrcPath });
  }
  mp3Paths.forEach((p) => {
    if (!pairedMp3s.has(p)) upsert(p, "mp3Path");
  });
  lrcPaths.forEach((p) => {
    if (!pairedLrcs.has(p)) upsert(p, "lrcPath");
  });

  return [...byKey.entries()].map(([key, e]) => ({
    key,
    label: e.label,
    mp3Path: e.mp3Path,
    lrcPath: e.lrcPath,
  }));
}

/**
 * Order tracks by where they appear in a video's current alignment. Tracks the alignment does not
 * place keep their incoming order (the order files were added), as do equal starts.
 * The input array is not modified.
 */
export function orderTracksByVideoStart(tracks: Track[], alignment: Alignment | null): Track[] {
  if (alignment === null || alignment.tracks.length === 0) return tracks;
  const startByKey = new Map(alignment.tracks.map((track) => [track.trackKey, track.videoStartSec]));
  return [...tracks].sort((a, b) => {
    const startA = startByKey.get(a.key);
    const startB = startByKey.get(b.key);
    if (startA !== undefined && startB !== undefined) return startA - startB;
    if (startA !== undefined) return -1;
    if (startB !== undefined) return 1;
    return 0;
  });
}
