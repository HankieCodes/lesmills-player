import { stemOf } from "./files";
import type { Track, TrackIdentity, TrackPair } from "./types";

/** Normalization shared by track keys read from a file name and from a saved identity. */
export function normalizeTrackKey(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function trackKeyOf(filePath: string): string {
  return normalizeTrackKey(stemOf(filePath));
}

export function leadingNumber(stem: string): number | null {
  const match = /^\s*(\d{1,3})(?!\d)/.exec(stem);
  return match === null ? null : Number(match[1]);
}

interface TrackSeed {
  label: string;
  mp3Path: string | null;
  lrcPath: string | null;
  order: number;
}

/**
 * Pair MP3 and LRC files into tracks by identical file name stem (case-insensitive), with
 * manual pairs taking precedence so files with unrelated names can be combined.
 * A track exists as soon as either file is present. Numbered files keep their number; the
 * rest get max+1 in the order added. Result is sorted by track number, then order added.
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
    byKey.set(key, { label: labelOf(filePath), mp3Path: null, lrcPath: null, order: byKey.size, [field]: filePath });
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
    byKey.set(key, { label, mp3Path: pair.mp3Path, lrcPath: pair.lrcPath, order: byKey.size });
  }
  mp3Paths.forEach((p) => {
    if (!pairedMp3s.has(p)) upsert(p, "mp3Path");
  });
  lrcPaths.forEach((p) => {
    if (!pairedLrcs.has(p)) upsert(p, "lrcPath");
  });

  const entries = [...byKey.entries()];
  let maxNumber = Math.max(0, ...entries.map(([, e]) => leadingNumber(e.label) ?? 0));
  const tracks: Track[] = entries.map(([key, e]) => {
    const own = leadingNumber(e.label);
    return { key, trackNo: own ?? ++maxNumber, label: e.label, mp3Path: e.mp3Path, lrcPath: e.lrcPath };
  });
  const order = new Map(entries.map(([key, e]) => [key, e.order]));
  return tracks.sort((a, b) => a.trackNo - b.trackNo || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}
