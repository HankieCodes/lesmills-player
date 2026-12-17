import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AnalyzeInput, AnalyzeOutput, AnalyzeProgress } from "../analyzer/analyzer";
import type { AboutInfo } from "../shared/about";
import type { FileKind } from "../shared/files";
import type { CaptionSource, GuidedAlignInput, GuidedAlignmentResult, LrcLoadResult, WorkspaceFile } from "../shared/types";

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;

const api = {
  analyze: (input: AnalyzeInput) => invoke<AnalyzeOutput>("lmplayer:analyze", input),
  /** Reanalyze one track only around a start picked in the alignment editor. */
  alignTrack: (input: GuidedAlignInput) => invoke<GuidedAlignmentResult>("lmplayer:alignTrack", input),
  loadLrc: (lrcPath: string) => invoke<LrcLoadResult | null>("lmplayer:lrc", lrcPath),
  /** Embedded captions extracted to a WebVTT track; null when ffmpeg cannot provide them. */
  captions: (videoPath: string) => invoke<CaptionSource | null>("lmplayer:captions", videoPath),
  /** Native multi-select file dialog (videos, MP3, LRC). */
  pickFiles: () => invoke<string[]>("lmplayer:pickFiles"),
  /** Native single-file picker used to replace or attach one file of a given kind. */
  pickFile: (kind: FileKind) => invoke<string | null>("lmplayer:pickFile", kind),
  exists: (paths: string[]) => invoke<Record<string, boolean>>("lmplayer:exists", paths),
  workspace: {
    load: () => invoke<WorkspaceFile | null>("lmplayer:workspace:load"),
    save: (workspace: WorkspaceFile) => invoke<void>("lmplayer:workspace:save", workspace),
    open: () => invoke<{ path: string; workspace: WorkspaceFile } | null>("lmplayer:workspace:open"),
    saveAs: (workspace: WorkspaceFile) => invoke<string | null>("lmplayer:workspace:saveAs", workspace),
  },
  clearCache: () => invoke<void>("lmplayer:cache:clear"),
  /** Version, copyright and the full ACKNOWLEDGEMENTS.txt for the About screen. */
  about: () => invoke<AboutInfo>("lmplayer:about"),
  /** Opens ACKNOWLEDGEMENTS.txt in the system's text editor; null on success, otherwise the reason. */
  openAcknowledgements: () => invoke<string | null>("lmplayer:openAcknowledgements"),
  /** Opens an HTTPS link in the system browser; rejects when the link cannot be opened. */
  openExternal: (url: string) => invoke<void>("lmplayer:openExternal", url),
  onAbout: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("lmplayer:about", handler);
    return () => {
      ipcRenderer.off("lmplayer:about", handler);
    };
  },
  /** Must run in the preload: File objects cannot cross IPC. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  onProgress: (listener: (progress: AnalyzeProgress) => void): (() => void) => {
    const handler = (_event: unknown, progress: AnalyzeProgress) => listener(progress);
    ipcRenderer.on("lmplayer:analyze-progress", handler);
    return () => {
      ipcRenderer.off("lmplayer:analyze-progress", handler);
    };
  },
};

contextBridge.exposeInMainWorld("lmplayer", api);

export type LmplayerApi = typeof api;
