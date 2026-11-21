import { describe, expect, it } from "vitest";
import { buildTracks } from "./tracks";
import {
  addPaths,
  cycleVideoLabel,
  emptyWorkspace,
  nextVideoLabel,
  parseWorkspace,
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
} from "./workspace";

describe("workspace", () => {
  it("sorts dropped files by type, ignores duplicates and reports unsupported files", () => {
    const first = addPaths(emptyWorkspace(), ["/v/class.M4V", "/m/01.mp3", "/m/01.lrc", "/x/readme.txt"]);
    expect(first.workspace.videos).toEqual([{ path: "/v/class.M4V", label: "Self", muted: false }]);
    expect(first.workspace.mp3s).toEqual(["/m/01.mp3"]);
    expect(first.workspace.lrcs).toEqual(["/m/01.lrc"]);
    expect(first.rejected).toEqual(["/x/readme.txt"]);
    const again = addPaths(first.workspace, ["/m/01.mp3"]);
    expect(again.duplicates).toEqual(["/m/01.mp3"]);
    expect(again.added).toBe(0);
  });

  it("rotates labels and prefers an unused preset after removals", () => {
    const first = addPaths(emptyWorkspace(), ["/v/a.mp4", "/v/b.mp4", "/v/c.mp4"]);
    expect(first.workspace.videos.map((v) => v.label)).toEqual(["Self", "Masterclass", "Self"]);
    expect(addPaths(first.workspace, ["/v/d.mp4"]).workspace.videos[3].label).toBe("Masterclass");
    expect(nextVideoLabel([])).toBe("Self");
    const withoutMaster = first.workspace.videos.filter((v) => v.path !== "/v/b.mp4");
    expect(nextVideoLabel(withoutMaster)).toBe("Masterclass");
  });

  it("cycles preset labels back to Self for custom text and trims/caps custom labels", () => {
    let ws = addPaths(emptyWorkspace(), ["/v/a.mp4"]).workspace;
    ws = cycleVideoLabel(ws, "/v/a.mp4");
    expect(ws.videos[0].label).toBe("Masterclass");
    ws = cycleVideoLabel(ws, "/v/a.mp4");
    expect(ws.videos[0].label).toBe("Self");
    ws = setVideoLabel(ws, "/v/a.mp4", "  My  class  ");
    expect(ws.videos[0].label).toBe("My class");
    ws = cycleVideoLabel(ws, "/v/a.mp4");
    expect(ws.videos[0].label).toBe("Self");
    expect(setVideoLabel(ws, "/v/a.mp4", "   ").videos[0].label).toBe("Self");
    expect(setVideoLabel(ws, "/v/a.mp4", "x".repeat(200)).videos[0].label).toHaveLength(80);
  });

  it("persists per-video settings and one shared MP3 playback setting", () => {
    let ws = addPaths(emptyWorkspace(), ["/v/a.mp4", "/m/01 - Warmup.mp3"]).workspace;
    ws = setVideoAudio(ws, "/v/a.mp4", { volume: 1.7, muted: true });
    ws = setVideoCaptions(ws, "/v/a.mp4", true);
    expect(ws.videos[0]).toMatchObject({ volume: 1, muted: true, captions: true });
    ws = setMp3Audio(ws, { volume: 0.45 });
    expect(ws.mp3Audio).toEqual({ volume: 0.45, muted: true });
    ws = setMp3Audio(ws, { muted: false });
    expect(ws.mp3Audio).toEqual({ volume: 0.45, muted: false });
  });

  it("rejects a non-v3 workspace, sanitizes v3 and assigns missing labels in order", () => {
    const parsed = parseWorkspace({
      version: 3,
      primaryVideoPath: "/v/missing.mp4",
      videos: [{ path: "/v/a.mp4" }, { nope: 1 }, { path: "/v/a.mp4" }, { path: "/v/b.mp4", label: "  Custom  ", volume: 9, muted: "yes", captions: true }],
      mp3s: ["/m/1.mp3", 3],
      lrcs: [],
      trackIdentities: [
        { path: "/m/1.mp3", key: " 01  WARMUP ", label: "01 Warmup" },
        { path: "/m/1.mp3", key: "dupe" },
        { path: "/m/nope.mp3", key: "gone" },
      ],
      mp3Audio: { volume: 1.5, muted: "yes" },
      manualAlignments: [{ videoPath: "/v/a.mp4", trackKey: "01 warmup", startSec: 10 }],
    });
    expect(parsed).toMatchObject({
      version: 3,
      primaryVideoPath: null,
      videos: [
        { path: "/v/a.mp4", label: "Self" },
        { path: "/v/b.mp4", label: "Custom", volume: 1, captions: true },
      ],
      mp3s: ["/m/1.mp3"],
      trackIdentities: [{ path: "/m/1.mp3", key: "01 warmup", label: "01 Warmup" }],
      mp3Audio: { volume: 1, muted: true },
    });
    expect(parseWorkspace({ version: 2, videos: [] })).toBeNull();
    expect(parseWorkspace({ version: 3 })).toMatchObject({ version: 3, primaryVideoPath: null, videos: [] });
  });

  it("pairs an LRC with an unmatched MP3, moving the MP3 out of an earlier pairing and dropping pairs with removed files", () => {
    const { workspace } = addPaths(emptyWorkspace(), ["/m/Song.mp3", "/m/Other.mp3", "/m/05 - Squats.lrc", "/m/06 - Press.lrc"]);
    const paired = setTrackPair(workspace, "/m/05 - Squats.lrc", "/m/Song.mp3");
    expect(paired.trackPairs).toEqual([{ mp3Path: "/m/Song.mp3", lrcPath: "/m/05 - Squats.lrc" }]);
    const moved = setTrackPair(paired, "/m/06 - Press.lrc", "/m/Song.mp3");
    expect(moved.trackPairs).toEqual([{ mp3Path: "/m/Song.mp3", lrcPath: "/m/06 - Press.lrc" }]);
    expect(removePath(moved, "/m/Song.mp3").trackPairs).toEqual([]);
    expect(removePath(moved, "/m/06 - Press.lrc").trackPairs).toEqual([]);
  });

  it("validates manual track pairs read from a workspace file", () => {
    const parsed = parseWorkspace({
      version: 3,
      mp3s: ["/m/1.mp3", "/m/2.mp3"],
      lrcs: ["/m/a.lrc", "/m/b.lrc"],
      trackPairs: [
        { mp3Path: "/m/1.mp3", lrcPath: "/m/a.lrc" },
        { mp3Path: "/m/2.mp3", lrcPath: "/m/a.lrc" },
        { lrcPath: "/m/b.lrc" },
        { mp3Path: "/m/1.mp3", lrcPath: "/m/b.lrc" },
      ],
    });
    expect(parsed?.trackPairs).toEqual([{ mp3Path: "/m/1.mp3", lrcPath: "/m/a.lrc" }]);
  });

  it("keeps manual alignments in the workspace, replaces them per video+track and removes them with the MP3", () => {
    const { workspace } = addPaths(emptyWorkspace(), ["/v/a.mov", "/m/01 - Warmup.mp3"]);
    const withManual = setManualAlignment(workspace, {
      videoPath: "/v/a.mov",
      trackKey: "01 - warmup",
      startSec: 62.5,
      method: "manual",
      confidence: null,
    });
    expect(withManual.manualAlignments).toHaveLength(1);
    const replaced = setManualAlignment(withManual, {
      videoPath: "/v/a.mov",
      trackKey: "01 - warmup",
      startSec: 64,
      method: "chromaprint",
      confidence: 0.8,
    });
    expect(replaced.manualAlignments).toEqual([
      { videoPath: "/v/a.mov", trackKey: "01 - warmup", startSec: 64, method: "chromaprint", confidence: 0.8 },
    ]);
    expect(removeManualAlignment(replaced, "/v/a.mov", "01 - warmup").manualAlignments).toEqual([]);
    expect(removePath(replaced, "/m/01 - Warmup.mp3").manualAlignments).toEqual([]);
  });

  it("validates manual alignments read from a workspace file", () => {
    const parsed = parseWorkspace({
      version: 3,
      videos: [{ path: "/v/a.mp4", label: "Self" }],
      mp3s: ["/m/01.mp3"],
      lrcs: [],
      manualAlignments: [
        { videoPath: "/v/a.mp4", trackKey: "01", startSec: 12.5, method: "chromaprint", confidence: 0.9 },
        { videoPath: "/v/a.mp4", trackKey: "01", startSec: 99 },
        { videoPath: "/v/a.mp4", trackKey: "bad", startSec: -1 },
        { trackKey: "no-video", startSec: 3 },
      ],
    });
    expect(parsed?.manualAlignments).toEqual([
      { videoPath: "/v/a.mp4", trackKey: "01", startSec: 12.5, method: "chromaprint", confidence: 0.9 },
    ]);
  });

  it("sets/clears the primary clock and remaps it when a video path is replaced", () => {
    let ws = addPaths(emptyWorkspace(), ["/v/a.mp4", "/v/b.mp4"]).workspace;
    ws = setPrimaryVideo(ws, "/v/a.mp4");
    expect(ws.primaryVideoPath).toBe("/v/a.mp4");
    ws = setManualAlignment(ws, { videoPath: "/v/a.mp4", trackKey: "01", startSec: 12, method: "manual", confidence: null });
    const replaced = replaceVideoPath(ws, "/v/a.mp4", "/v/new.mp4");
    expect(replaced.primaryVideoPath).toBe("/v/new.mp4");
    expect(replaced.manualAlignments[0].videoPath).toBe("/v/new.mp4");
    expect(replaceVideoPath(ws, "/v/a.mp4", "/v/b.mp4")).toBe(ws);
    expect(removePath(replaced, "/v/new.mp4").primaryVideoPath).toBeNull();
  });

  it("replaces a track file without changing its key, label, pairs, shared audio or manual starts", () => {
    let ws = addPaths(emptyWorkspace(), ["/m/05 - Squats.mp3", "/m/05 - Squats.lrc"]).workspace;
    const track = buildTracks(ws.mp3s, ws.lrcs, ws.trackPairs, ws.trackIdentities)[0];
    ws = setMp3Audio(ws, { volume: 0.6, muted: false });
    ws = setManualAlignment(ws, { videoPath: "/v/a.mp4", trackKey: track.key, startSec: 30, method: "manual", confidence: null });
    const replaced = replaceTrackFile(ws, track, "mp3", "/m/squats_final.mp3");
    expect(replaced.mp3s).toEqual(["/m/squats_final.mp3"]);
    expect(replaced.trackIdentities).toEqual([{ path: "/m/squats_final.mp3", key: track.key, label: track.label }]);
    expect(replaced.mp3Audio).toEqual(ws.mp3Audio);
    expect(replaced.manualAlignments).toEqual(ws.manualAlignments);
    const nextTrack = buildTracks(replaced.mp3s, replaced.lrcs, replaced.trackPairs, replaced.trackIdentities)[0];
    expect(nextTrack).toMatchObject({ key: track.key, trackNo: 5, label: track.label });
    expect(replaceTrackFile(ws, track, "mp3", "/m/05 - Squats.lrc")).toBe(ws);
  });

  it("removes one track's files while keeping the shared MP3 setting, then all tracks", () => {
    let ws = addPaths(emptyWorkspace(), ["/v/a.mp4", "/m/01 - A.mp3", "/m/01 - A.lrc", "/m/02 - B.mp3"]).workspace;
    ws = setMp3Audio(ws, { volume: 0.5 });
    ws = setManualAlignment(ws, { videoPath: "/v/a.mp4", trackKey: "01 - a", startSec: 3, method: "manual", confidence: null });
    const track = buildTracks(ws.mp3s, ws.lrcs, ws.trackPairs, ws.trackIdentities)[0];
    const afterOne = removeTrack(ws, track);
    expect(afterOne.mp3s).toEqual(["/m/02 - B.mp3"]);
    expect(afterOne.lrcs).toEqual([]);
    expect(afterOne.mp3Audio).toEqual(ws.mp3Audio);
    expect(afterOne.manualAlignments).toEqual([]);
    const afterAll = removeAllTracks(afterOne);
    expect(afterAll.mp3s).toEqual([]);
    expect(afterAll.videos).toHaveLength(1);
  });
});
