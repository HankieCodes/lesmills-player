import { describe, expect, it } from "vitest";
import { buildTracks, orderTracksByVideoStart } from "./tracks";
import type { Alignment } from "./types";

describe("buildTracks", () => {
  it("pairs an MP3 and an LRC with the same stem, case-insensitively, across folders", () => {
    const tracks = buildTracks(["C:\\a\\05 - Squats.mp3"], ["D:\\b\\05 - SQUATS.lrc"]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ mp3Path: "C:\\a\\05 - Squats.mp3", lrcPath: "D:\\b\\05 - SQUATS.lrc" });
  });

  it("creates a track from either file alone", () => {
    const tracks = buildTracks(["/m/01 - A.mp3"], ["/m/02 - B.lrc"]);
    expect(tracks.map((t) => [t.label, !!t.mp3Path, !!t.lrcPath])).toEqual([
      ["01 - A", true, false],
      ["02 - B", false, true],
    ]);
  });

  it("keeps insertion order regardless of numbers in file names", () => {
    const tracks = buildTracks(["/m/Warmup.mp3", "/m/03 - Legs.mp3", "/m/Cooldown.mp3", "/m/01 - Hi.mp3"], []);
    expect(tracks.map((t) => t.label)).toEqual(["Warmup", "03 - Legs", "Cooldown", "01 - Hi"]);
  });

  it("combines a manually paired MP3 and LRC that share no name, keeping the LRC's label", () => {
    const tracks = buildTracks(["/m/Song.mp3"], ["/m/05 - Squats.lrc"], [{ mp3Path: "/m/Song.mp3", lrcPath: "/m/05 - Squats.lrc" }]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      key: "05 - squats",
      label: "05 - Squats",
      mp3Path: "/m/Song.mp3",
      lrcPath: "/m/05 - Squats.lrc",
    });
  });

  it("leaves files out of manual pairs in the natural pairing, and ignores pairs whose files are gone", () => {
    const tracks = buildTracks(
      ["/m/Song.mp3", "/m/02 - Press.mp3", "/m/Gone.mp3"],
      ["/m/05 - Squats.lrc", "/m/02 - Press.lrc"],
      [
        { mp3Path: "/m/Song.mp3", lrcPath: "/m/05 - Squats.lrc" },
        { mp3Path: "/m/Gone.mp3", lrcPath: "/m/Nowhere.lrc" },
      ],
    );
    expect(tracks.map((t) => [t.label, !!t.mp3Path, !!t.lrcPath])).toEqual([
      ["05 - Squats", true, true],
      ["02 - Press", true, true],
      ["Gone", true, false],
    ]);
  });

  it("keeps a swapped file's original key and label through its identity", () => {
    const identities = [{ path: "/m/squats_final.mp3", key: "05 - squats", label: "05 - Squats" }];
    const tracks = buildTracks(["/m/squats_final.mp3"], ["/m/05 - Squats.lrc"], [], identities);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      key: "05 - squats",
      label: "05 - Squats",
      mp3Path: "/m/squats_final.mp3",
      lrcPath: "/m/05 - Squats.lrc",
    });
  });

  it("prefers the LRC identity, then the MP3 identity, for a manual pair", () => {
    const tracks = buildTracks(
      ["/m/number5.mp3"],
      ["/m/warmup.lrc"],
      [{ mp3Path: "/m/number5.mp3", lrcPath: "/m/warmup.lrc" }],
      [{ path: "/m/number5.mp3", key: "05 - squats", label: "05 - Squats" }],
    );
    expect(tracks[0]).toMatchObject({ key: "05 - squats", label: "05 - Squats" });
  });
});

function alignmentOf(starts: Array<[trackKey: string, videoStartSec: number]>): Alignment {
  return {
    version: 2,
    video: { fileName: "primary.mp4", filePath: "/v/primary.mp4", durationSec: 600 },
    tracks: starts.map(([trackKey, videoStartSec]) => ({
      trackKey,
      mp3Path: `/m/${trackKey}.mp3`,
      videoStartSec,
      mp3StartSec: 0,
      confidence: 1,
      method: "chromaprint",
    })),
    generatedAt: "",
    alignerVersion: "",
  };
}

describe("orderTracksByVideoStart", () => {
  const tracks = buildTracks(["/m/01 - A.mp3", "/m/02 - B.mp3", "/m/03 - C.mp3"], []);

  it("orders tracks by their start in the aligned video, not by incoming order", () => {
    const alignment = alignmentOf([
      ["01 - a", 200],
      ["02 - b", 0],
      ["03 - c", 100],
    ]);
    expect(orderTracksByVideoStart(tracks, alignment).map((t) => t.label)).toEqual(["02 - B", "03 - C", "01 - A"]);
  });

  it("falls back to the incoming order for tracks the alignment does not place", () => {
    const alignment = alignmentOf([["03 - c", 100]]);
    expect(orderTracksByVideoStart(tracks, alignment).map((t) => t.label)).toEqual(["03 - C", "01 - A", "02 - B"]);
  });

  it("keeps the incoming order with no alignment and does not mutate its input", () => {
    expect(orderTracksByVideoStart(tracks, null)).toBe(tracks);
    expect(orderTracksByVideoStart(tracks, alignmentOf([]))).toBe(tracks);
    expect(tracks.map((t) => t.label)).toEqual(["01 - A", "02 - B", "03 - C"]);
  });
});
