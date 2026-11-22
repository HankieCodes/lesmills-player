import { useEffect, useState } from "react";
import { fileNameOf } from "../../shared/files";
import type { Mp3AudioSettings, Track } from "../../shared/types";
import { DropdownMenu, MenuItem, MenuSeparator, MenuSlider, MenuSubmenu } from "./Menu";

interface Mp3MenuProps {
  tracks: Track[];
  missing: Set<string>;
  activeKey: string | null;
  /** Tracks with a start on the primary video; the others cannot be jumped to. */
  jumpableKeys: Set<string>;
  onJumpToTrack: (track: Track) => void;
  onFixAlignment: (track: Track) => void;
  /** One setting for the shared MP3 player, not one per track. */
  audio: Mp3AudioSettings;
  onSetAudio: (audio: { volume?: number; muted?: boolean }) => void;
  /** Detached files, offered as targets for Link to MP3 / Link to LRC. */
  unpairedMp3s: Track[];
  unpairedLrcs: Track[];
  onLink: (track: Track, candidate: Track) => void;
  onReplaceFile: (track: Track, kind: "mp3" | "lrc") => void;
  onRemoveTrack: (track: Track) => void;
  onRemoveAll: () => void;
}

function fileNote(path: string | null, missing: Set<string>): string {
  if (path === null) return "none";
  return missing.has(path) ? `${fileNameOf(path)} (missing)` : fileNameOf(path);
}

function LinkMenu({
  label,
  candidates,
  kind,
  onLink,
}: {
  label: string;
  candidates: Track[];
  kind: "mp3" | "lrc";
  onLink: (candidate: Track) => void;
}) {
  return (
    <MenuSubmenu label={label}>
      {candidates.length === 0 && <MenuItem disabled onSelect={() => undefined}>No unpaired {kind.toUpperCase()}s</MenuItem>}
      {candidates.map((candidate) => {
        const path = kind === "mp3" ? candidate.mp3Path : candidate.lrcPath;
        if (path === null) return null;
        return (
          <MenuItem key={candidate.key} onSelect={() => onLink(candidate)}>
            {candidate.label} · {fileNameOf(path)}
          </MenuItem>
        );
      })}
    </MenuSubmenu>
  );
}

function TrackMenu({
  track,
  missing,
  isActive,
  jumpableKeys,
  onJumpToTrack,
  onFixAlignment,
  unpairedMp3s,
  unpairedLrcs,
  onLink,
  onReplaceFile,
  onRemoveTrack,
}: {
  track: Track;
  missing: Set<string>;
  isActive: boolean;
  jumpableKeys: Set<string>;
  onJumpToTrack: Mp3MenuProps["onJumpToTrack"];
  onFixAlignment: Mp3MenuProps["onFixAlignment"];
  unpairedMp3s: Track[];
  unpairedLrcs: Track[];
  onLink: Mp3MenuProps["onLink"];
  onReplaceFile: Mp3MenuProps["onReplaceFile"];
  onRemoveTrack: Mp3MenuProps["onRemoveTrack"];
}) {
  const state = track.mp3Path === null ? "no MP3" : track.lrcPath === null ? "no LRC" : isActive ? "active" : "";
  const canJump = jumpableKeys.has(track.key);
  const canFix = track.mp3Path !== null && !missing.has(track.mp3Path);

  return (
    <MenuSubmenu
      label={
        <span className="menu-track-row">
          <span className={isActive ? "menu-track-name active" : "menu-track-name"}>
            {track.label}
          </span>
          {state !== "" && <span className="menu-track-state dim">{state}</span>}
        </span>
      }
    >
      <MenuItem
        disabled={!canJump}
        title={canJump ? "Seek all videos to this track's start in the primary video" : "No start in the primary video yet"}
        onSelect={() => onJumpToTrack(track)}
      >
        Jump to track
      </MenuItem>
      <MenuItem
        disabled={!canFix}
        title={canFix ? "Correct this track's start in the alignment editor" : "A playable MP3 is needed to fix alignment"}
        onSelect={() => onFixAlignment(track)}
      >
        Fix alignment
      </MenuItem>
      {(canJump || canFix) && <MenuSeparator />}
      {track.lrcPath !== null && track.mp3Path === null && (
        <LinkMenu label="Link to MP3" candidates={unpairedMp3s} kind="mp3" onLink={(candidate) => onLink(track, candidate)} />
      )}
      {track.mp3Path !== null && track.lrcPath === null && (
        <LinkMenu label="Link to LRC" candidates={unpairedLrcs} kind="lrc" onLink={(candidate) => onLink(track, candidate)} />
      )}
      {(track.mp3Path !== null || track.lrcPath !== null) && (
        <MenuSubmenu label="Set File Path">
          {track.mp3Path !== null && <MenuItem onSelect={() => onReplaceFile(track, "mp3")}>MP3: {fileNote(track.mp3Path, missing)}</MenuItem>}
          {track.lrcPath !== null && <MenuItem onSelect={() => onReplaceFile(track, "lrc")}>LRC: {fileNote(track.lrcPath, missing)}</MenuItem>}
        </MenuSubmenu>
      )}
      <MenuSeparator />
      <MenuItem onSelect={() => onRemoveTrack(track)}>Remove from workspace</MenuItem>
    </MenuSubmenu>
  );
}

/** Choreography header menu: shared audio, one entry per track, plus Remove all. */
export function Mp3Menu(props: Mp3MenuProps) {
  const { tracks, missing, activeKey, jumpableKeys, onJumpToTrack, onFixAlignment, audio, unpairedMp3s, unpairedLrcs, onLink, onSetAudio, onRemoveAll } =
    props;
  const [draft, setDraft] = useState(audio.volume);
  useEffect(() => setDraft(audio.volume), [audio.volume]);

  return (
    <DropdownMenu
      label="⋯"
      title="Choreography audio and files"
      align="end"
      className="menu-trigger"
      onOpenChange={(open) => {
        if (!open) setDraft(audio.volume);
      }}
    >
      <MenuSlider
        label="Volume"
        value={draft}
        onChange={setDraft}
        onCommit={(value) => {
          if (value !== audio.volume) onSetAudio({ volume: value });
        }}
      />
      <MenuItem onSelect={() => onSetAudio({ muted: !audio.muted })}>{audio.muted ? "Unmute" : "Mute"}</MenuItem>
      <MenuSeparator />
      {tracks.length === 0 && <MenuItem onSelect={() => undefined}>No tracks yet</MenuItem>}
      {tracks.map((track) => (
        <TrackMenu
          key={track.key}
          track={track}
          missing={missing}
          isActive={track.key === activeKey}
          jumpableKeys={jumpableKeys}
          onJumpToTrack={onJumpToTrack}
          onFixAlignment={onFixAlignment}
          unpairedMp3s={unpairedMp3s}
          unpairedLrcs={unpairedLrcs}
          onLink={onLink}
          onReplaceFile={props.onReplaceFile}
          onRemoveTrack={props.onRemoveTrack}
        />
      ))}
      {tracks.length > 0 && <MenuSeparator />}
      <MenuItem onSelect={onRemoveAll} disabled={tracks.length === 0}>
        Remove all tracks…
      </MenuItem>
    </DropdownMenu>
  );
}
