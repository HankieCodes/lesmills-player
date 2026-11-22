import { useCallback, useEffect, useRef, useState } from "react";
import { statusForConfidence } from "../../analyzer/status";
import { VIDEO_LABELS, type CaptionSource, type MatchReport } from "../../shared/types";
import { isPresetLabel } from "../../shared/workspace";
import type { VideoAnalysis } from "../types";
import { uiLog } from "../logging";
import { DropdownMenu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSlider, MenuSubmenu } from "./Menu";

interface VideoTileProps {
  path: string;
  fileName: string;
  label: string;
  missing: boolean;
  isReference: boolean;
  volume: number;
  muted: boolean;
  captions: boolean;
  /** Extracted WebVTT sidecar, or null when none could be produced. */
  caption: CaptionSource | null;
  analysis: VideoAnalysis | undefined;
  /** False when this video has no alignment (or the reference has none): it just plays from 0:00. */
  synced: boolean;
  /** Confidence of the current track in this video; null if unknown. */
  confidence: number | null;
  /** True when the current track's start was set in the alignment editor. */
  manual: boolean;
  /** True when this video has no match for the current track. */
  missingTrack: boolean;
  report: MatchReport | null;
  registerRef: (path: string, el: HTMLVideoElement | null) => void;
  onDuration: (path: string, durationSec: number) => void;
  onCycleLabel: (path: string) => void;
  onSetLabel: (path: string, label: string) => void;
  onOpenLabelModal: (path: string) => void;
  onSetPrimary: (path: string) => void;
  onAudio: (path: string, audio: { volume?: number; muted?: boolean }) => void;
  onCaptions: (path: string, on: boolean) => void;
  onSetFilePath: (path: string) => void;
  onRemove: (path: string) => void;
}

/** Why the picture is unusable: a media error, or a file Chromium demuxes but has no decoder for. */
type PlaybackProblem = "error" | "no-picture";

function captionTracks(video: HTMLVideoElement): TextTrack[] {
  return Array.from(video.textTracks).filter((track) => track.kind === "subtitles" || track.kind === "captions");
}

export function VideoTile(props: VideoTileProps) {
  const { path, fileName, label, missing, isReference, volume, muted, captions, caption, analysis, synced, confidence, manual, missingTrack, report, registerRef } =
    props;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captionWarned = useRef(false);
  const [problem, setProblem] = useState<PlaybackProblem | null>(null);
  const [hasCaptions, setHasCaptions] = useState(false);
  const [draftVolume, setDraftVolume] = useState(volume);
  const status = confidence === null || manual ? null : statusForConfidence(confidence);
  const unmatched = report?.results.filter((r) => r.status === "unmatched").length ?? 0;
  const running = analysis?.running ?? null;
  const presetLabel = VIDEO_LABELS.find((preset) => preset.toLowerCase() === label.toLowerCase()) ?? "";

  useEffect(() => setDraftVolume(volume), [volume]);

  const setVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el;
      registerRef(path, el);
    },
    [path, registerRef],
  );

  // Chromium exposes text tracks only after metadata (and may add more later).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const refresh = () => setHasCaptions(captionTracks(video).length > 0);
    const tracks = video.textTracks;
    tracks.addEventListener("addtrack", refresh);
    tracks.addEventListener("removetrack", refresh);
    refresh();
    return () => {
      tracks.removeEventListener("addtrack", refresh);
      tracks.removeEventListener("removetrack", refresh);
    };
  }, [path, missing]);

  // React does not reliably apply `volume`/`muted` as props, so drive the element directly.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = muted;
  }, [volume, muted, path, missing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = captionTracks(video);
    for (const track of tracks) track.mode = captions ? "showing" : "disabled";
    if (captions && tracks.length === 0 && !captionWarned.current) {
      captionWarned.current = true;
      uiLog("warn", `captions on but no caption tracks available in ${path}`);
    }
    if (tracks.length > 0) captionWarned.current = false;
  }, [captions, caption?.src, hasCaptions, path, missing]);

  const noCaptions = !hasCaptions;

  return (
    <div className="tile">
      <div className="tile-header">
        <button
          className="badge-button"
          title={`Label: ${label}. Click to cycle ${isPresetLabel(label) ? "Self ↔ Masterclass" : "back to Self"}; use ⋯ → Change label → Other… for custom text.`}
          onClick={() => props.onCycleLabel(path)}
        >
          {label}
        </button>
        <span className="tile-subtitle dim" title={path}>
          {fileName}
        </span>
        {isReference && <span className="badge dim" title="This video drives the master clock">clock</span>}
        {!missing && !synced && <span className="badge low" title="Add the MP3s for this class so the video can be aligned">not synced</span>}
        {manual && (
          <span className="badge manual" title="Current track start was set in the alignment editor">
            sync manual
          </span>
        )}
        {status && (
          <span className={`badge ${status}`} title="Alignment confidence for the current track">
            sync {(confidence! * 100).toFixed(0)}%{status === "low" ? " – low" : ""}
          </span>
        )}
        {unmatched > 0 && <span className="badge low">{unmatched} track(s) unmatched</span>}
        <span className="spacer" />
        {!missing && (
          <button onClick={() => props.onAudio(path, { muted: !muted })} title={muted ? "Unmute this video" : "Mute this video"}>
            {muted ? "Unmute" : "Mute"}
          </button>
        )}
        <DropdownMenu
          label="⋯"
          title="Video actions"
          align="end"
          className="menu-trigger"
          onOpenChange={(open) => {
            if (!open) setDraftVolume(volume);
          }}
        >
          <MenuSubmenu label="Change label">
            <MenuRadioGroup value={presetLabel} onValueChange={(value) => props.onSetLabel(path, value)}>
              {VIDEO_LABELS.map((preset) => (
                <MenuRadioItem key={preset} value={preset}>
                  {preset}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuItem onSelect={() => props.onOpenLabelModal(path)}>Other…</MenuItem>
          </MenuSubmenu>
          <MenuItem disabled={isReference || missing} onSelect={() => props.onSetPrimary(path)}>
            Set as Primary (clock)
          </MenuItem>
          <MenuSeparator />
          <MenuSlider label="Volume" value={draftVolume} disabled={missing} onChange={setDraftVolume} onCommit={(value) => props.onAudio(path, { volume: value })} />
          <MenuItem disabled={missing} onSelect={() => props.onAudio(path, { muted: !muted })}>
            {muted ? "Unmute" : "Mute"}
          </MenuItem>
          <MenuItem
            checked={captions}
            disabled={noCaptions && !captions}
            title={noCaptions ? "No captions could be extracted from this file" : undefined}
            onSelect={() => props.onCaptions(path, !captions)}
          >
            Show Closed Captions
          </MenuItem>
          <MenuSeparator />
          {missing && <MenuItem onSelect={() => props.onSetFilePath(path)}>Set File Path…</MenuItem>}
          <MenuItem onSelect={() => props.onRemove(path)}>Remove from workspace</MenuItem>
        </DropdownMenu>
      </div>
      <div className="video-wrap">
        {missing ? (
          <div className="video-note center">
            File not found:
            <br />
            {path}
          </div>
        ) : (
          <video
            src={`lmplayer://local/${encodeURIComponent(path)}`}
            ref={setVideoRef}
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              const video = e.currentTarget;
              props.onDuration(path, video.duration);
              setHasCaptions(captionTracks(video).length > 0);
              // Chromium demuxes containers it cannot decode (e.g. HEVC in a .MOV) without
              // firing an error: `canplay` arrives, audio decodes, but the video track stays
              // 0×0 and the element paints black. A video track that loads has a size.
              if (video.videoWidth === 0) {
                setProblem("no-picture");
                uiLog("warn", `no picture for ${path} (unsupported video codec?)`);
              }
            }}
            onError={() => {
              setProblem("error");
              uiLog("warn", `video error for ${path}`);
            }}
            onLoadStart={() => setProblem(null)}
          >
            {caption && (
              <track key={caption.src} kind="captions" src={caption.src} srcLang={caption.srcLang || undefined} label={caption.label} />
            )}
          </video>
        )}
        {problem && !missing && (
          <div className="video-note center">
            {problem === "no-picture"
              ? "No picture: this video's codec isn't supported by the player (e.g. HEVC/H.265). Alignment still works if its audio decodes."
              : "This video can't be played here (unsupported codec?). Alignment still works if its audio decodes."}
          </div>
        )}
        {missingTrack && !running && <div className="video-note">No alignment for this track in this video</div>}
        {analysis?.error && !running && <div className="video-note error">Analysis failed: {analysis.error}</div>}
        {running && (
          <div className="video-progress">
            <span>{running.message}</span>
            <div className="progress">
              <div style={{ width: `${Math.round(running.fraction * 100)}%` }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
