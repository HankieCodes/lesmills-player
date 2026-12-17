import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveBinaryPath, type BinaryPathOptions } from "./binaries";

describe("resolveBinaryPath", () => {
  let appPath: string;

  beforeEach(() => {
    appPath = mkdtempSync(path.join(tmpdir(), "lmplayer-binaries-"));
  });

  afterEach(() => {
    rmSync(appPath, { recursive: true, force: true });
  });

  const options = (platform: NodeJS.Platform, arch: string, overrides: Partial<BinaryPathOptions> = {}): BinaryPathOptions => ({
    isPackaged: false,
    resourcesPath: path.join(appPath, "packaged-resources"),
    appPath,
    platform,
    arch,
    ...overrides,
  });

  const addBinary = (...parts: string[]): string => {
    const binary = path.join(appPath, "resources", ...parts);
    mkdirSync(path.dirname(binary), { recursive: true });
    writeFileSync(binary, "binary");
    return binary;
  };

  it.each([
    ["win32", "x64", "win", "ffmpeg.exe"],
    ["darwin", "x64", "mac-x64", "fpcalc"],
    ["darwin", "arm64", "mac-arm64", "ffmpeg"],
    ["linux", "x64", "linux-x64", "fpcalc"],
    ["linux", "arm64", "linux-arm64", "ffmpeg"],
  ] as const)("prefers matching %s %s resources", (platform, arch, directory, fileName) => {
    const binary = addBinary(directory, fileName);

    expect(resolveBinaryPath(fileName.startsWith("ffmpeg") ? "ffmpeg" : "fpcalc", options(platform, arch))).toBe(binary);
  });

  it("falls back to the resources root before PATH", () => {
    const binary = addBinary("ffmpeg");

    expect(resolveBinaryPath("ffmpeg", options("linux", "x64"))).toBe(binary);
  });

  it("resolves each binary independently when a platform directory is incomplete", () => {
    const platformBinary = addBinary("linux-x64", "ffmpeg");
    const rootBinary = addBinary("fpcalc");

    expect(resolveBinaryPath("ffmpeg", options("linux", "x64"))).toBe(platformBinary);
    expect(resolveBinaryPath("fpcalc", options("linux", "x64"))).toBe(rootBinary);
  });

  it("falls back to the executable name on PATH when no resource binary exists", () => {
    expect(resolveBinaryPath("ffmpeg", options("linux", "x64"))).toBe("ffmpeg");
    expect(resolveBinaryPath("fpcalc", options("win32", "x64"))).toBe("fpcalc.exe");
  });

  it("uses packaged bin paths without checking development resources", () => {
    const packagedOptions = options("win32", "x64", { isPackaged: true });

    expect(resolveBinaryPath("ffmpeg", packagedOptions)).toBe(path.join(packagedOptions.resourcesPath, "bin", "ffmpeg.exe"));
    expect(resolveBinaryPath("fpcalc", { ...packagedOptions, platform: "linux" })).toBe(
      path.join(packagedOptions.resourcesPath, "bin", "fpcalc"),
    );
  });
});