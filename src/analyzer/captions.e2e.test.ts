import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CaptionExtractor } from "./captions";

/**
 * End-to-end caption extraction. Needs a real ffmpeg:
 *   LMPLAYER_FFMPEG=/path/ffmpeg pnpm test
 * Skipped otherwise.
 */
const ffmpeg = process.env.LMPLAYER_FFMPEG ?? "";

describe.skipIf(!ffmpeg)("Caption extraction end-to-end", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lmplayer-captions-e2e-"));
  const cacheDir = path.join(dir, "cache");
  const withCaptions = path.join(dir, "with-captions.mp4");
  const withoutCaptions = path.join(dir, "without-captions.mp4");

  beforeAll(() => {
    const srt = path.join(dir, "lines.srt");
    fs.writeFileSync(srt, "1\n00:00:00,000 --> 00:00:01,500\nHello captions\n\n2\n00:00:01,600 --> 00:00:02,900\nSecond cue\n");
    const common = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=3"];
    execFileSync(ffmpeg, [
      ...common,
      "-f",
      "srt",
      "-i",
      srt,
      "-map",
      "0:v",
      "-map",
      "1:s",
      "-c:v",
      "mpeg4",
      "-c:s",
      "mov_text",
      "-shortest",
      withCaptions,
    ]);
    execFileSync(ffmpeg, [...common, "-c:v", "mpeg4", withoutCaptions]);
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("extracts a mov_text stream to WebVTT and caches it", async () => {
    const extractor = new CaptionExtractor({ ffmpegPath: ffmpeg, cacheDir });
    const first = await extractor.extract(withCaptions);
    expect(first).not.toBeNull();
    expect(first?.codec).toBe("mov_text");
    expect(first?.cueCount).toBeGreaterThanOrEqual(2);
    expect(fs.readFileSync(first!.filePath, "utf8")).toContain("Hello captions");

    const second = await extractor.extract(withCaptions);
    expect(second?.filePath).toBe(first?.filePath);
  });

  it("returns null and remembers videos with no subtitle stream", async () => {
    const extractor = new CaptionExtractor({ ffmpegPath: ffmpeg, cacheDir });
    expect(await extractor.extract(withoutCaptions)).toBeNull();
    expect(await extractor.extract(withoutCaptions)).toBeNull();
  });
});
