import * as fs from "fs";
import * as path from "path";
import {
  cachedSha256,
  captionVttPath,
  readCaptionRecord,
  writeCaptionRecord,
  type CaptionRecord,
} from "../cache/cache";
import { runProcess } from "./process";

/** Bump when the extraction changes so old VTT files are regenerated. */
export const CAPTION_VERSION = "1";

export type CaptionLog = (level: "info" | "warn" | "error", message: string, detail?: unknown) => void;

export interface CaptionExtractorOptions {
  ffmpegPath?: string;
  cacheDir: string;
  onLog?: CaptionLog;
}

/** What a video yielded, including where the generated WebVTT lives on disk. */
export interface ExtractedCaptions {
  filePath: string;
  language: string | null;
  codec: string;
  cueCount: number;
}

interface SubtitleStream {
  /** Absolute stream index in the container, for `-map 0:<index>`. */
  index: number;
  language: string | null;
  codec: string;
}

const ISO_639_1: Record<string, string> = {
  eng: "en",
  spa: "es",
  fre: "fr",
  fra: "fr",
  ger: "de",
  deu: "de",
  ita: "it",
  por: "pt",
  nld: "nl",
  dut: "nl",
  zho: "zh",
  chi: "zh",
  jpn: "ja",
  kor: "ko",
  rus: "ru",
  ara: "ar",
  hin: "hi",
};

/** ffmpeg reports `eng` and friends; `<track srclang>` expects a BCP-47 tag. */
export function toSrcLang(language: string | null): string {
  if (language === null) return "";
  const tag = language.toLowerCase();
  if (tag === "und" || tag === "zxx") return "";
  return ISO_639_1[tag] ?? language;
}

/**
 * Pull subtitle streams out of ffmpeg's `Stream #0:6[0x7](eng): Subtitle: mov_text ...` listing.
 * No ffprobe is shipped with the app, so this is the cheapest way to discover what a file has.
 */
export function parseSubtitleStreams(listing: string): SubtitleStream[] {
  const streams: SubtitleStream[] = [];
  const line = /^\s*Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([^)]+)\))?:\s*Subtitle:\s*([\w-]+)/i;
  for (const text of listing.split(/\r?\n/)) {
    const match = line.exec(text);
    if (match === null) continue;
    streams.push({ index: Number(match[1]), language: match[2] ?? null, codec: match[3] });
  }
  return streams;
}

/** A generated file is only usable if it has a WebVTT header and at least one cue. */
export function validWebVtt(text: string): boolean {
  const body = text.replace(/^\uFEFF/, "").trimStart();
  return body.startsWith("WEBVTT") && body.includes("-->");
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Extracts embedded text subtitles to WebVTT so Chromium can render them via `<track>`. */
export class CaptionExtractor {
  private readonly ffmpegPath: string;
  private readonly cacheDir: string;
  private readonly log: CaptionLog;

  constructor(options: CaptionExtractorOptions) {
    this.ffmpegPath = options.ffmpegPath ?? "ffmpeg";
    this.cacheDir = options.cacheDir;
    this.log = options.onLog ?? (() => undefined);
  }

  /**
   * Cached by video content hash. A "none" result is cached too; a missing ffmpeg binary is not,
   * so installing one later does not require clearing the cache.
   */
  async extract(videoPath: string): Promise<ExtractedCaptions | null> {
    let sha: string;
    try {
      sha = await cachedSha256(videoPath, this.cacheDir);
    } catch (error) {
      this.log("warn", `[captions] cannot hash ${videoPath}: ${message(error)}`);
      return null;
    }

    const cached = await readCaptionRecord(sha, this.cacheDir).catch(() => null);
    const vttPath = captionVttPath(sha, this.cacheDir);
    if (cached?.version === CAPTION_VERSION) {
      if (cached.kind === "none") return null;
      if (await fs.promises.access(vttPath).then(() => true, () => false)) {
        this.log("info", `[captions] cache hit ${videoPath} (${cached.codec}, ${cached.cueCount} cue(s))`);
        return { filePath: vttPath, language: cached.language, codec: cached.codec, cueCount: cached.cueCount };
      }
    }

    const listing = await runProcess(this.ffmpegPath, ["-hide_banner", "-i", videoPath]);
    if (listing.code === null) {
      this.log("warn", `[captions] ffmpeg unavailable for ${videoPath}: ${listing.stderr.trim()}`);
      return null;
    }
    const streams = parseSubtitleStreams(listing.stderr).slice(0, 8);
    if (streams.length === 0) {
      this.log("info", `[captions] no subtitle streams in ${videoPath}`);
      await this.remember(sha, { version: CAPTION_VERSION, kind: "none" });
      return null;
    }

    await fs.promises.mkdir(path.dirname(vttPath), { recursive: true });
    for (const stream of streams) {
      // Write beside the final file so the rename never crosses a filesystem boundary.
      const temporary = `${vttPath}.${stream.index}.tmp`;
      const result = await runProcess(this.ffmpegPath, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        videoPath,
        "-map",
        `0:${stream.index}`,
        "-c:s",
        "webvtt",
        "-f",
        "webvtt",
        temporary,
      ]);
      if (result.code !== 0) {
        this.log("warn", `[captions] stream ${stream.index} (${stream.codec}) could not be converted: ${result.stderr.trim()}`);
        await fs.promises.rm(temporary, { force: true });
        continue;
      }
      let text: string;
      try {
        text = await fs.promises.readFile(temporary, "utf8");
      } catch (error) {
        this.log("warn", `[captions] stream ${stream.index} produced no file: ${message(error)}`);
        continue;
      }
      if (!validWebVtt(text)) {
        this.log("warn", `[captions] stream ${stream.index} produced no WebVTT cues`);
        await fs.promises.rm(temporary, { force: true });
        continue;
      }
      const cueCount = text.split(/\r?\n/).filter((line) => line.includes("-->")).length;
      await fs.promises.rename(temporary, vttPath);
      await this.remember(sha, { version: CAPTION_VERSION, kind: "vtt", language: stream.language, codec: stream.codec, cueCount });
      this.log("info", `[captions] extracted ${stream.codec} from ${videoPath} to ${vttPath} (${cueCount} cue(s))`);
      return { filePath: vttPath, language: stream.language, codec: stream.codec, cueCount };
    }

    this.log("warn", `[captions] no subtitle stream in ${videoPath} could be converted to WebVTT`);
    await this.remember(sha, { version: CAPTION_VERSION, kind: "none" });
    return null;
  }

  private async remember(sha: string, record: CaptionRecord): Promise<void> {
    try {
      await writeCaptionRecord(sha, record, this.cacheDir);
    } catch (error) {
      this.log("warn", `[captions] cache write failed for ${sha}: ${message(error)}`);
    }
  }
}
