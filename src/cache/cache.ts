import { createHash } from "crypto";
import { createReadStream, promises as fs } from "fs";
import * as path from "path";
import type { Alignment, AlignmentMethod, ParsedLrc } from "../shared/types";

/** The cache lives in the Electron userData dir; LMPLAYER_CACHE_DIR overrides it (tests, scripts). */
export function getCacheDir(userDataDir: string): string {
  const fromEnv = process.env.LMPLAYER_CACHE_DIR;
  return fromEnv && fromEnv.length > 0 ? fromEnv : userDataDir;
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: string | Buffer) => {
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

export type CacheLogLevel = "info" | "warn" | "error";
export type CacheLog = (level: CacheLogLevel, message: string, detail?: unknown) => void;

let cacheLog: CacheLog | null = null;

/** The Electron main log, injected so the cache stays free of Electron imports. */
export function setCacheLogger(logger: CacheLog | null): void {
  cacheLog = logger;
}

/**
 * Writes to one target are serialized in-process, and every write gets its own temp name
 * (pid + counter). Two concurrent writes to the same JSON used to share a temp path, so the
 * second rename failed with ENOENT and could clobber the first result.
 */
const writeQueues = new Map<string, Promise<void>>();
let tempCounter = 0;

async function writeJsonNow(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${++tempCounter}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(value), "utf8");
    try {
      await fs.rename(tmp, filePath);
    } catch {
      // A transient failure (a virus scanner or another writer) is worth one retry.
      await fs.rename(tmp, filePath);
    }
  } catch (error) {
    await fs.rm(tmp, { force: true });
    throw error;
  }
}

/** Write via a unique temp file so a crash never leaves half a JSON file behind. */
export function writeJson(filePath: string, value: unknown): Promise<void> {
  const previous = writeQueues.get(filePath) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => writeJsonNow(filePath, value));
  const forget = () => {
    if (writeQueues.get(filePath) === next) writeQueues.delete(filePath);
  };
  next.then(forget, forget);
  writeQueues.set(filePath, next);
  return next;
}

const HEX = /^[0-9a-f]{64}$/;

/** Cache entries are named from hex digests and version strings only, which are safe on every OS. */
function entryPath(cacheDir: string, folder: string, ...parts: string[]): string {
  for (const part of parts) {
    if (!HEX.test(part) && !/^\d+\.\d+\.\d+$/.test(part)) throw new Error(`Unsafe cache key: ${part}`);
  }
  return path.join(cacheDir, "cache", folder, `${parts.join("__")}.json`);
}

/** SHA-256 of a file, remembered by path + size + mtime so large videos are hashed once. */
export async function cachedSha256(filePath: string, cacheDir: string): Promise<string> {
  const stat = await fs.stat(filePath);
  const key = `${path.resolve(filePath)}|${stat.size}|${Math.round(stat.mtimeMs)}`;
  const indexPath = path.join(cacheDir, "cache", "hashes.json");
  const index = await readHashesIndex(indexPath);
  if (HEX.test(index[key] ?? "")) return index[key];
  const digest = await sha256File(filePath);
  const latest = await readHashesIndex(indexPath);
  latest[key] = digest;
  await writeJson(indexPath, latest);
  return digest;
}

/** The hash index is a convenience: an unreadable one is rebuilt, and that is logged. */
async function readHashesIndex(indexPath: string): Promise<Record<string, string>> {
  const exists = await fs.access(indexPath).then(
    () => true,
    () => false,
  );
  if (!exists) return {};
  const value = await readJson<Record<string, string>>(indexPath);
  if (value !== null) return value;
  cacheLog?.("warn", `cache: hashes index corrupted, rebuilding ${indexPath}`);
  return {};
}

/** Fingerprint series + energy envelope of one audio source (a video's soundtrack or an MP3). */
export interface AudioFeatures {
  durationSec: number;
  fingerprint: number[];
  envelope: number[];
  envelopeFrameSec: number;
}

export function readFeatures(sha: string, version: string, cacheDir: string): Promise<AudioFeatures | null> {
  return readJson<AudioFeatures>(entryPath(cacheDir, "features", sha, version));
}

export function writeFeatures(sha: string, version: string, features: AudioFeatures, cacheDir: string): Promise<void> {
  return writeJson(entryPath(cacheDir, "features", sha, version), features);
}

/** Result of matching one MP3 against one video. Cached even when nothing matched. */
export interface TrackMatchRecord {
  startSec: number | null;
  confidence: number;
  method: AlignmentMethod | null;
  reason: string;
}

export function readMatch(
  videoSha: string,
  mp3Sha: string,
  version: string,
  cacheDir: string,
): Promise<TrackMatchRecord | null> {
  return readJson<TrackMatchRecord>(entryPath(cacheDir, "matches", videoSha, mp3Sha, version));
}

export function writeMatch(
  videoSha: string,
  mp3Sha: string,
  version: string,
  record: TrackMatchRecord,
  cacheDir: string,
): Promise<void> {
  return writeJson(entryPath(cacheDir, "matches", videoSha, mp3Sha, version), record);
}

/** The assembled alignment JSON (PLAN §4.1) for a video; informational, rebuilt on every analysis. */
export function writeAlignment(videoSha: string, version: string, alignment: Alignment, cacheDir: string): Promise<void> {
  return writeJson(entryPath(cacheDir, "alignments", videoSha, version), alignment);
}

export function readParsedLrc(lrcSha: string, cacheDir: string): Promise<ParsedLrc | null> {
  return readJson<ParsedLrc>(entryPath(cacheDir, "lrcs", lrcSha));
}

export function writeParsedLrc(lrcSha: string, lrc: ParsedLrc, cacheDir: string): Promise<void> {
  return writeJson(entryPath(cacheDir, "lrcs", lrcSha), lrc);
}

/**
 * Outcome of looking for embedded captions in a video. "none" is cached too, so a video
 * without captions does not have its subtitle streams probed again on every launch.
 */
export type CaptionRecord =
  | { version: string; kind: "none" }
  | { version: string; kind: "vtt"; language: string | null; codec: string; cueCount: number };

/** The WebVTT file lives beside its JSON record, named only from the video's content hash. */
export function captionVttPath(videoSha: string, cacheDir: string): string {
  return path.join(cacheDir, "cache", "captions", `${videoSha}.vtt`);
}

export function readCaptionRecord(videoSha: string, cacheDir: string): Promise<CaptionRecord | null> {
  return readJson<CaptionRecord>(entryPath(cacheDir, "captions", videoSha));
}

export function writeCaptionRecord(videoSha: string, record: CaptionRecord, cacheDir: string): Promise<void> {
  return writeJson(entryPath(cacheDir, "captions", videoSha), record);
}

export async function clearCache(cacheDir: string): Promise<void> {
  await fs.rm(path.join(cacheDir, "cache"), { recursive: true, force: true });
}
