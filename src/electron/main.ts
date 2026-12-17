import { app, BrowserWindow, dialog, ipcMain, protocol } from "electron";
import { createReadStream, promises as fs } from "fs";
import * as path from "path";
import { Readable } from "stream";
import { Analyzer, type AnalyzeInput } from "../analyzer/analyzer";
import { CaptionExtractor, toSrcLang } from "../analyzer/captions";
import { clearCache, getCacheDir, readJson, setCacheLogger, writeJson } from "../cache/cache";
import { AUDIO_EXTENSIONS, LRC_EXTENSIONS, VIDEO_EXTENSIONS, type FileKind } from "../shared/files";
import { parseWorkspace } from "../shared/workspace";
import type { CaptionSource, GuidedAlignInput, WorkspaceFile } from "../shared/types";
import { resolveBinaryPath } from "./binaries";
import { log, logPath } from "./log";
import { contentTypeFor, type ByteRange, parseByteRange } from "./media";

/** Files the media protocol serves: media plus the WebVTT sidecars extracted from videos. */
const SERVABLE_EXTENSIONS = new Set([...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ".vtt"]);
let mainWindow: BrowserWindow | null = null;
let analysisQueue: Promise<unknown> = Promise.resolve();

protocol.registerSchemesAsPrivileged([
  { scheme: "lmplayer", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let analyzer: Analyzer | null = null;
function getAnalyzer(): Analyzer {
  analyzer ??= new Analyzer({
    ffmpegPath: resolveBinaryPath("ffmpeg", {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      platform: process.platform,
      arch: process.arch,
    }),
    fpcalcPath: resolveBinaryPath("fpcalc", {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      platform: process.platform,
      arch: process.arch,
    }),
    cacheDir: getCacheDir(app.getPath("userData")),
    onProgress: (progress) => mainWindow?.webContents.send("lmplayer:analyze-progress", progress),
    onLog: log,
  });
  return analyzer;
}

let captions: CaptionExtractor | null = null;
function getCaptions(): CaptionExtractor {
  captions ??= new CaptionExtractor({
    ffmpegPath: resolveBinaryPath("ffmpeg", {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      platform: process.platform,
      arch: process.arch,
    }),
    cacheDir: getCacheDir(app.getPath("userData")),
    onLog: log,
  });
  return captions;
}

const workingWorkspacePath = () => path.join(app.getPath("userData"), "workspace.json");

/** One-line workspace counts for the log, including the clock when one is set. */
function workspaceSummary(workspace: WorkspaceFile): string {
  const clock = workspace.primaryVideoPath ? ` primary=${workspace.primaryVideoPath}` : " primary=none";
  return `videos=${workspace.videos.length} mp3s=${workspace.mp3s.length} lrcs=${workspace.lrcs.length} pairs=${workspace.trackPairs.length}${clock}`;
}

const dotless = (extensions: string[]) => extensions.map((e) => e.slice(1));
const WORKSPACE_FILTER = { name: "Les Mills Player workspace", extensions: ["json"] };

/** A file body as a web stream, optionally just one byte range. */
function fileBody(filePath: string, range?: ByteRange): ReadableStream<Uint8Array> {
  const stream = createReadStream(filePath, range ? { start: range.start, end: range.end } : undefined);
  return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
}

function registerMediaProtocol(): void {
  protocol.handle("lmplayer", async (request) => {
    const url = new URL(request.url);
    let filePath: string;
    try {
      filePath = decodeURIComponent(url.pathname.slice(1));
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (url.host !== "local" || !SERVABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
      log("warn", `media: forbidden ${request.url}`);
      return new Response("Forbidden", { status: 403 });
    }

    // <video> only learns it can seek when the response advertises byte ranges, and
    // net.fetch on file:// does not forward Range (electron/electron#38749), so ranges
    // are resolved here: 206 with Content-Range for a seek, 200 with the full size otherwise.
    let size: number;
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        log("warn", `media: not a file ${filePath}`);
        return new Response("Not found", { status: 404 });
      }
      size = stat.size;
    } catch (error) {
      log("warn", `media: stat/404 ${filePath}`, error);
      return new Response("Not found", { status: 404 });
    }

    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Content-Type": contentTypeFor(filePath),
      "Cache-Control": "no-store",
    });
    const range = parseByteRange(request.headers.get("range"), size);

    if (range.kind === "unsatisfiable") {
      log("warn", `media: unsatisfiable range for ${filePath} (size ${size})`);
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    if (request.method === "HEAD") {
      headers.set("Content-Length", String(size));
      return new Response(null, { status: 200, headers });
    }
    if (range.kind === "partial") {
      headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
      headers.set("Content-Length", String(range.end - range.start + 1));
      return new Response(fileBody(filePath, range), { status: 206, headers });
    }
    headers.set("Content-Length", String(size));
    return new Response(fileBody(filePath), { status: 200, headers });
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 900,
    minHeight: 600,
    title: "Les Mills Player",
    backgroundColor: "#0d0d0d",
    icon: path.join(__dirname, "..", "renderer", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.on("closed", () => {
    mainWindow = null;
  });

  const wc = win.webContents;
  const levels = ["verbose", "info", "warn", "error"] as const;
  wc.on("console-message", (_e, level, message, line, sourceId) =>
    log(level >= 2 ? (level === 2 ? "warn" : "error") : "info", `[renderer:${levels[level] ?? level}] ${message} (${sourceId}:${line})`),
  );
  wc.on("preload-error", (_e, preloadPath, error) => log("error", `preload failed: ${preloadPath}`, error));
  wc.on("did-fail-load", (_e, code, description, url) => log("error", `did-fail-load ${code} ${description} ${url}`));
  wc.on("did-finish-load", () => log("info", `did-finish-load ${wc.getURL()}`));
  wc.on("render-process-gone", (_e, details) => log("error", "render-process-gone", details));
  wc.on("unresponsive", () => log("warn", "window unresponsive"));

  // F12 / Ctrl+Shift+I toggles DevTools even though the menu bar is hidden.
  wc.on("before-input-event", (event, input) => {
    const toggle = input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i");
    if (input.type === "keyDown" && toggle) {
      wc.toggleDevTools();
      event.preventDefault();
    }
  });
  if (process.argv.includes("--devtools") || process.env.LMPLAYER_DEVTOOLS === "1") {
    wc.once("did-finish-load", () => wc.openDevTools({ mode: "detach" }));
  }

  const indexHtml = path.join(__dirname, "..", "renderer", "index.html");
  log("info", `loading ${indexHtml}`);
  void win.loadFile(indexHtml).catch((error: unknown) => log("error", "loadFile failed", error));
}

function registerIpc(): void {
  const dialogFor = <T>(show: (parent: BrowserWindow | undefined) => Promise<T>) => show(mainWindow ?? undefined);

  ipcMain.handle("lmplayer:pickFiles", async () => {
    const result = await dialogFor((parent) => {
      const options: Electron.OpenDialogOptions = {
        title: "Add videos, MP3s and LRC files",
        properties: ["openFile", "multiSelections"],
        filters: [
          { name: "All supported files", extensions: dotless([...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...LRC_EXTENSIONS]) },
          { name: "Videos", extensions: dotless(VIDEO_EXTENSIONS) },
          { name: "MP3 audio", extensions: dotless(AUDIO_EXTENSIONS) },
          { name: "LRC choreography", extensions: dotless(LRC_EXTENSIONS) },
          { name: "All files", extensions: ["*"] },
        ],
      };
      return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle("lmplayer:pickFile", async (_event, kind: FileKind) => {
    const extensions = kind === "video" ? VIDEO_EXTENSIONS : kind === "mp3" ? AUDIO_EXTENSIONS : LRC_EXTENSIONS;
    const title = kind === "video" ? "Choose a video" : kind === "mp3" ? "Choose an MP3" : "Choose an LRC file";
    const options: Electron.OpenDialogOptions = {
      title,
      properties: ["openFile"],
      filters: [{ name: dotless(extensions).map((e) => `.${e}`).join(" "), extensions: dotless(extensions) }, { name: "All files", extensions: ["*"] }],
    };
    const result = await dialogFor((parent) => (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)));
    const picked = result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
    log("info", `pickFile ${kind}: ${picked ?? "canceled"}`);
    return picked;
  });

  ipcMain.handle("lmplayer:exists", async (_event, paths: string[]) => {
    const entries = await Promise.all(
      paths.map(async (p) => [
        p,
        await fs.access(p).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") log("error", `exists check failed for ${p}`, error);
            return false;
          },
        ),
      ] as const),
    );
    return Object.fromEntries(entries);
  });

  ipcMain.handle("lmplayer:lrc", (_event, lrcPath: string) => getAnalyzer().loadLrc(lrcPath));

  ipcMain.handle("lmplayer:captions", async (_event, videoPath: string): Promise<CaptionSource | null> => {
    const result = await getCaptions().extract(videoPath);
    if (result === null) return null;
    const srcLang = toSrcLang(result.language);
    return {
      src: `lmplayer://local/${encodeURIComponent(result.filePath)}`,
      srcLang,
      label: srcLang === "" ? "Captions" : srcLang.toUpperCase(),
      codec: result.codec,
      cueCount: result.cueCount,
    };
  });

  // One analysis job at a time (see PLAN §10); the editor's guided reanalysis shares the queue.
  const enqueue = <T>(label: string, job: () => Promise<T>): Promise<T> => {
    const next = analysisQueue.then(job);
    analysisQueue = next.catch((error: unknown) => log("error", label, error));
    return next;
  };

  ipcMain.handle("lmplayer:analyze", (_event, input: AnalyzeInput) => {
    log("info", `analyze ${input.videoPath} against ${input.tracks.length} track(s)`);
    return enqueue("analysis failed", () => getAnalyzer().analyzeVideo(input));
  });

  ipcMain.handle("lmplayer:alignTrack", (_event, input: GuidedAlignInput) => {
    log("info", `align ${input.mp3Path} near ${input.startSec.toFixed(2)} s in ${input.videoPath}`);
    return enqueue("guided alignment failed", () => getAnalyzer().alignTrackNear(input));
  });

  ipcMain.handle("lmplayer:workspace:load", async () => {
    const filePath = workingWorkspacePath();
    const raw = await readJson<unknown>(filePath);
    if (raw === null) {
      log("info", `workspace: none at ${filePath}`);
      return null;
    }
    const workspace = parseWorkspace(raw);
    if (workspace === null) {
      log("warn", `workspace: unsupported or invalid file ignored ${filePath}`);
      return null;
    }
    if (typeof (raw as Record<string, unknown>).primaryVideoPath === "string" && workspace.primaryVideoPath === null) {
      log("warn", `workspace: primary clock was invalid, falling back to the first video (${filePath})`);
    }
    log("info", `workspace: loaded ${workspaceSummary(workspace)} from ${filePath}`);
    return workspace;
  });

  ipcMain.handle("lmplayer:workspace:save", async (_event, workspace: WorkspaceFile) => {
    try {
      await writeJson(workingWorkspacePath(), workspace);
      log("info", `workspace: saved ${workspaceSummary(workspace)}`);
    } catch (error) {
      log("error", "workspace: save failed", error);
      throw error;
    }
  });

  ipcMain.handle("lmplayer:workspace:open", async () => {
    const options: Electron.OpenDialogOptions = { title: "Open workspace", properties: ["openFile"], filters: [WORKSPACE_FILTER] };
    const result = await dialogFor((parent) => (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)));
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const raw = await readJson<unknown>(filePath);
    const workspace = parseWorkspace(raw);
    if (workspace === null) {
      log("warn", `workspace: open rejected ${filePath}`);
      throw new Error(`${path.basename(filePath)} is not an Les Mills Player workspace file.`);
    }
    log("info", `workspace: open ${filePath} (${workspaceSummary(workspace)})`);
    return { path: filePath, workspace };
  });

  ipcMain.handle("lmplayer:workspace:saveAs", async (_event, workspace: WorkspaceFile) => {
    const options: Electron.SaveDialogOptions = {
      title: "Save a copy of the workspace",
      defaultPath: "class.lmplayer.json",
      filters: [WORKSPACE_FILTER],
    };
    const result = await dialogFor((parent) => (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options)));
    if (result.canceled || !result.filePath) return null;
    try {
      await writeJson(result.filePath, workspace);
      log("info", `workspace: save copy ${result.filePath} (${workspaceSummary(workspace)})`);
    } catch (error) {
      log("error", `workspace: save copy failed ${result.filePath}`, error);
      throw error;
    }
    return result.filePath;
  });

  ipcMain.handle("lmplayer:cache:clear", async () => {
    const dir = getCacheDir(app.getPath("userData"));
    await clearCache(dir);
    log("info", `cache cleared ${dir}`);
  });
}

process.on("uncaughtException", (error) => log("error", "uncaughtException", error));
process.on("unhandledRejection", (reason) => log("error", "unhandledRejection", reason));

void app.whenReady().then(() => {
  const userData = app.getPath("userData");
  setCacheLogger(log);
  log("info", `Les Mills Player ${app.getVersion()} electron ${process.versions.electron} ${process.platform} ${process.arch}`);
  log("info", `packaged=${app.isPackaged} resources=${process.resourcesPath} userData=${userData} cache=${getCacheDir(userData)} log=${logPath()}`);
  registerMediaProtocol();
  registerIpc();
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
