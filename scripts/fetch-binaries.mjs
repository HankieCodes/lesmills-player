import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FPCALC_VERSION = "1.6.2";

// Apple Silicon only. gunnaringe/ffmpeg-lgpl builds a pinned, minimal LGPL ffmpeg
// (no --enable-gpl, no --enable-nonfree) and publishes the matching sources and
// license texts. The other prebuilt Mac ARM options are either nonfree
// (osxexperts) or GPLv3 (evermeet/martin-riedl).
const FFMPEG_LGPL_TAG = "9.0.2-3";
const FFMPEG_LGPL_URL = `https://github.com/gunnaringe/ffmpeg-lgpl/releases/download/${FFMPEG_LGPL_TAG}`;
const FFMPEG_ARM64 = { file: "ffmpeg-darwin-arm64", sha256: "51104cf67913e9fd125fbe78896c2dd0ba783a94d4ac1d82c1629d20fe612f60" };
const FFMPEG_LICENSE = { file: "LICENSES.txt", sha256: "534e84cf26a952ee8a31a0475440974452838df47e258b3fd4fe296b29d1d559" };
// BtbN's -lgpl variant: no GPL-only or nonfree libraries. The "latest" tag floats,
// so the acknowledgements name the build reported by `ffmpeg -version`.
const FFMPEG_WIN_URL = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip";
const FFMPEG_STATIC_TAG = "b6.1.1";
const FFMPEG_STATIC_URL = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_STATIC_TAG}`;

const CHROMAPRINT_URL = `https://github.com/acoustid/chromaprint/releases/download/v${FPCALC_VERSION}`;

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function download(url, dest, expectedSha256) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (expectedSha256 !== undefined) {
    const actual = sha256(body);
    if (actual !== expectedSha256) {
      throw new Error(`Checksum mismatch for ${url}\n  expected ${expectedSha256}\n  actual   ${actual}`);
    }
  }
  writeFileSync(dest, body);
}

/** Downloads a pinned file unless an identical copy is already present. */
async function ensure(url, dest, expectedSha256, label) {
  if (existsSync(dest)) {
    const actual = sha256(readFileSync(dest));
    if (actual === expectedSha256) return;
    console.warn(`${label} at ${dest} does not match the pinned checksum; downloading it again`);
  }
  await download(url, dest, expectedSha256);
  console.log(`Fetched ${label} into ${path.relative(root, dest)}`);
}

async function fetchWindows(outDir, tmp) {
  const fpcalcDir = `chromaprint-fpcalc-${FPCALC_VERSION}-windows-x86_64`;
  await download(`${CHROMAPRINT_URL}/${fpcalcDir}.zip`, path.join(tmp, "fpcalc.zip"));
  execFileSync("unzip", ["-o", "-q", path.join(tmp, "fpcalc.zip"), "-d", tmp]);
  copyFileSync(path.join(tmp, fpcalcDir, "fpcalc.exe"), path.join(outDir, "fpcalc.exe"));

  await download(FFMPEG_WIN_URL, path.join(tmp, "ffmpeg.zip"));
  execFileSync("unzip", ["-o", "-q", path.join(tmp, "ffmpeg.zip"), "*/bin/ffmpeg.exe", "-d", tmp]);
  copyFileSync(path.join(tmp, "ffmpeg-master-latest-win64-lgpl", "bin", "ffmpeg.exe"), path.join(outDir, "ffmpeg.exe"));
}

async function fetchMac(outDir, tmp) {
  const fpcalcDir = `chromaprint-fpcalc-${FPCALC_VERSION}-macos-arm64`;
  await download(`${CHROMAPRINT_URL}/${fpcalcDir}.tar.gz`, path.join(tmp, `${fpcalcDir}.tar.gz`));
  execFileSync("tar", ["-xzf", path.join(tmp, `${fpcalcDir}.tar.gz`), "-C", tmp]);
  copyFileSync(path.join(tmp, fpcalcDir, "fpcalc"), path.join(outDir, "fpcalc"));

  await download(`${FFMPEG_LGPL_URL}/${FFMPEG_ARM64.file}`, path.join(outDir, "ffmpeg"), FFMPEG_ARM64.sha256);
  chmodSync(path.join(outDir, "ffmpeg"), 0o755);
  chmodSync(path.join(outDir, "fpcalc"), 0o755);
}

async function fetchLinux(outDir, tmp, arch) {
  const fpcalcArch = arch === "x64" ? "x86_64" : "arm64";
  const fpcalcDir = `chromaprint-fpcalc-${FPCALC_VERSION}-linux-${fpcalcArch}`;
  await download(`${CHROMAPRINT_URL}/${fpcalcDir}.tar.gz`, path.join(tmp, `${fpcalcDir}.tar.gz`));
  execFileSync("tar", ["-xzf", path.join(tmp, `${fpcalcDir}.tar.gz`), "-C", tmp]);
  copyFileSync(path.join(tmp, fpcalcDir, "fpcalc"), path.join(outDir, "fpcalc"));

  await download(`${FFMPEG_STATIC_URL}/ffmpeg-linux-${arch}`, path.join(outDir, "ffmpeg"));
  chmodSync(path.join(outDir, "ffmpeg"), 0o755);
  chmodSync(path.join(outDir, "fpcalc"), 0o755);
}

/** The license texts live in the repo so the acknowledgements build works offline; verify them against the release. */
async function ensureLicenses() {
  await ensure(`${FFMPEG_LGPL_URL}/${FFMPEG_LICENSE.file}`, path.join(root, "resources", "licenses", "ffmpeg-lgpl.txt"), FFMPEG_LICENSE.sha256, "FFmpeg license text");
}

const TARGETS = {
  win: { dir: "win", files: ["ffmpeg.exe", "fpcalc.exe"], fetch: fetchWindows },
  "mac-arm64": { dir: "mac-arm64", files: ["ffmpeg", "fpcalc"], fetch: fetchMac },
  "linux-x64": { dir: "linux-x64", files: ["ffmpeg", "fpcalc"], fetch: (out, tmp) => fetchLinux(out, tmp, "x64") },
  "linux-arm64": { dir: "linux-arm64", files: ["ffmpeg", "fpcalc"], fetch: (out, tmp) => fetchLinux(out, tmp, "arm64") },
};
const GROUPS = { win: ["win"], mac: ["mac-arm64"], linux: ["linux-x64", "linux-arm64"] };

const group = process.argv[2];
if (!GROUPS[group]) {
  console.error(`Usage: fetch-binaries.mjs <${Object.keys(GROUPS).join("|")}>`);
  process.exit(1);
}

for (const name of GROUPS[group]) {
  const target = TARGETS[name];
  const outDir = path.join(root, "resources", target.dir);
  if (target.files.every((file) => existsSync(path.join(outDir, file)))) {
    console.log(`Binaries already present in resources/${target.dir}`);
    continue;
  }
  mkdirSync(outDir, { recursive: true });
  const tmp = mkdtempSync(path.join(tmpdir(), "lmplayer-bin-"));
  try {
    await target.fetch(outDir, tmp);
    console.log(`Fetched ${target.files.join(" and ")} into resources/${target.dir}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

await ensureLicenses();
