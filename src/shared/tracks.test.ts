import { describe, expect, it } from "vitest";
import { buildTracks } from "./tracks";

describe("buildTracks", () => {
  it("pairs an MP3 and an LRC with the same stem, case-insensitively, across folders", () => {
    const tracks = buildTracks(["C:\\a\\05 - Squats.mp3"], ["D:\\b\\05 - SQUATS.lrc"]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ trackNo: 5, mp3Path: "C:\\a\\05 - Squats.mp3", lrcPath: "D:\\b\\05 - SQUATS.lrc" });
  });

  it("creates a track from either file alone", () => {
    const tracks = buildTracks(["/m/01 - A.mp3"], ["/m/02 - B.lrc"]);
    expect(tracks.map((t) => [t.trackNo, !!t.mp3Path, !!t.lrcPath])).toEqual([
      [1, true, false],
      [2, false, true],
    ]);
  });

  it("numbers files without a leading number after the highest, in the order added, and sorts by number", () => {
    const tracks = buildTracks(["/m/Warmup.mp3", "/m/03 - Legs.mp3", "/m/Cooldown.mp3", "/m/01 - Hi.mp3"], []);
    expect(tracks.map((t) => [t.trackNo, t.label])).toEqual([
      [1, "01 - Hi"],
      [3, "03 - Legs"],
      [4, "Warmup"],
      [5, "Cooldown"],
    ]);
  });

  it("combines a manually paired MP3 and LRC that share no name, keeping the LRC's label and number", () => {
    const tracks = buildTracks(["/m/Song.mp3"], ["/m/05 - Squats.lrc"], [{ mp3Path: "/m/Song.mp3", lrcPath: "/m/05 - Squats.lrc" }]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      key: "05 - squats",
      trackNo: 5,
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
    expect(tracks.map((t) => [t.trackNo, !!t.mp3Path, !!t.lrcPath])).toEqual([
      [2, true, true],
      [5, true, true],
      [6, true, false],
    ]);
  });

  it("keeps a swapped file's original key, number and label through its identity", () => {
    const identities = [{ path: "/m/squats_final.mp3", key: "05 - squats", label: "05 - Squats" }];
    const tracks = buildTracks(["/m/squats_final.mp3"], ["/m/05 - Squats.lrc"], [], identities);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      key: "05 - squats",
      trackNo: 5,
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
    expect(tracks[0]).toMatchObject({ key: "05 - squats", trackNo: 5, label: "05 - Squats" });
  });
});
