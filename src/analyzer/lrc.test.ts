import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { Analyzer, type AnalyzerLogLevel } from "./analyzer";
import { cueAt, parseLrc, sortCues } from "./lrc";

const dirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lmplayer-lrc-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("parseLrc", () => {
  it("parses mm:ss.cc cues into timeSec + text", () => {
    const parsed = parseLrc("[00:12.34] 10 reps of The Box (The Box)\n[00:20.00] 8 reps of the press (Press)", "track.lrc");
    expect(parsed.cues).toHaveLength(2);
    expect(parsed.cues[0]).toEqual({ timeSec: 12.34, text: "10 reps of The Box (The Box)" });
    expect(parsed.cues[1].timeSec).toBeCloseTo(20, 5);
    expect(parsed.cues[1].text).toBe("8 reps of the press (Press)");
  });

  it("parses cues without centiseconds", () => {
    const parsed = parseLrc("[01:05] hello");
    expect(parsed.cues).toHaveLength(1);
    expect(parsed.cues[0].timeSec).toBe(65);
  });

  it("skips metadata lines", () => {
    const parsed = parseLrc("[ti:BodyPump]\n[ar:Hank]\n[00:01.00] go hard", "track.lrc");
    expect(parsed.cues).toHaveLength(1);
    expect(parsed.cues[0].text).toBe("go hard");
  });

  it("strips a leading BOM and tolerates CRLF and blank cue text", () => {
    const parsed = parseLrc("\ufeff[00:01.00] first\r\n[00:02.00]   \r\n\r\n[00:03,50]  third  ", "track.lrc");
    expect(parsed.cues.map((cue) => cue.text)).toEqual(["first", "third"]);
    expect(parsed.cues[1].timeSec).toBeCloseTo(3.5);
  });
});

describe("Analyzer.loadLrc", () => {
  const analyzerFor = (cacheDir: string, lines: AnalyzerLogLevel[] = []) =>
    new Analyzer({ cacheDir, onLog: (level) => lines.push(level) });

  it("parses an LRC even when the cache cannot be written", async () => {
    const dir = tmp();
    const lrcPath = path.join(dir, "01 - A.lrc");
    fs.writeFileSync(lrcPath, "\ufeff[00:01.00] go", "utf8");
    // Make <dir>/cache a file: every cache write must fail.
    fs.writeFileSync(path.join(dir, "cache"), "not a directory");
    const lines: AnalyzerLogLevel[] = [];
    const result = await analyzerFor(dir, lines).loadLrc(lrcPath);
    expect(result?.lrc.cues).toEqual([{ timeSec: 1, text: "go" }]);
    expect(result?.warning).toBeNull();
    expect(lines).toContain("warn");
  });

  it("reports an empty file in the warning, and an unreadable file with an error log", async () => {
    const dir = tmp();
    const empty = path.join(dir, "empty.lrc");
    fs.writeFileSync(empty, "[ti:Nothing]\n", "utf8");
    const lines: AnalyzerLogLevel[] = [];
    const analyzer = analyzerFor(dir, lines);
    expect((await analyzer.loadLrc(empty))?.warning).toMatch(/no choreography cues/);
    expect(lines).toContain("warn");
    expect(await analyzer.loadLrc(path.join(dir, "missing.lrc"))).toBeNull();
    expect(lines).toContain("error");
  });
});

describe("sortCues", () => {
  it("sorts cues by ascending time", () => {
    const sorted = sortCues([
      { timeSec: 30, text: "b" },
      { timeSec: 10, text: "a" },
      { timeSec: 20, text: "c" },
    ]);
    expect(sorted.map((c) => c.text)).toEqual(["a", "c", "b"]);
  });
});

describe("cueAt", () => {
  it("returns the last cue at or before the time", () => {
    const cues = [
      { timeSec: 10, text: "a" },
      { timeSec: 20, text: "b" },
      { timeSec: 30, text: "c" },
    ];
    expect(cueAt(cues, 15)?.text).toBe("a");
    expect(cueAt(cues, 20)?.text).toBe("b");
    expect(cueAt(cues, 5)).toBeNull();
  });
});
