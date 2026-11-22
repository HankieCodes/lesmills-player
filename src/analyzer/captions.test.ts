import { describe, expect, it } from "vitest";
import { parseSubtitleStreams, toSrcLang, validWebVtt } from "./captions";

const FFMPEG_LISTING = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'class.m4v':
  Metadata:
    major_brand     : mp42
  Duration: 01:07:55.90, start: 0.000000, bitrate: 1123 kb/s
  Stream #0:0(eng): Video: h264 (avc1 / 0x31637661), yuv420p, 1280x720
  Stream #0:1(eng): Audio: aac (mp4a / 0x6134706D), 48000 Hz, stereo
  Stream #0:2(eng): Audio: aac (mp4a / 0x6134706D), 48000 Hz, stereo
  Stream #0:5(eng): Data: bin_data (text / 0x74657874)
  Stream #0:6[0x7](eng): Subtitle: mov_text (tx3g / 0x67337874), 1280x108, 0 kb/s (default)
At least one output file must be specified
`;

describe("parseSubtitleStreams", () => {
  it("finds subtitle streams and their absolute stream index, language and codec", () => {
    expect(parseSubtitleStreams(FFMPEG_LISTING)).toEqual([{ index: 6, language: "eng", codec: "mov_text" }]);
  });

  it("finds several subtitle streams and allows a missing language", () => {
    const listing = `  Stream #0:1: Subtitle: subrip
  Stream #0:4: Subtitle: webvtt
`;
    expect(parseSubtitleStreams(listing)).toEqual([
      { index: 1, language: null, codec: "subrip" },
      { index: 4, language: null, codec: "webvtt" },
    ]);
  });

  it("ignores video, audio and data streams", () => {
    expect(parseSubtitleStreams(FFMPEG_LISTING.split("\n").filter((l) => !l.includes("Subtitle:")).join("\n"))).toEqual([]);
  });
});

describe("validWebVtt", () => {
  it("accepts a file with a header and cues", () => {
    expect(validWebVtt("WEBVTT\n\n00:00.000 --> 00:03.000\n(MUSIC PLAYS)\n")).toBe(true);
  });

  it("accepts a UTF-8 BOM", () => {
    expect(validWebVtt("\uFEFFWEBVTT\n\n00:00.000 --> 00:01.000\nHi\n")).toBe(true);
  });

  it("rejects a header with no cues and non-VTT text", () => {
    expect(validWebVtt("WEBVTT\n\n")).toBe(false);
    expect(validWebVtt("not a subtitle file\n00:00 --> 00:01\n")).toBe(false);
  });
});

describe("toSrcLang", () => {
  it("maps common three-letter tags and passes unknown ones through", () => {
    expect(toSrcLang("eng")).toBe("en");
    expect(toSrcLang("FRA")).toBe("fr");
    expect(toSrcLang("zzz")).toBe("zzz");
    expect(toSrcLang("und")).toBe("");
    expect(toSrcLang(null)).toBe("");
  });
});
