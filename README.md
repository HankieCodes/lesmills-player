# Les Mills Player

Aligns Les Mills release MP3s to recordings of a class being taught (and to masterclass videos) with local audio fingerprinting, then plays the videos and the LRC choreography in sync. Electron desktop app; spec in [PLAN.md](PLAN.md).

## Using it

Add any of these, in any order, by dropping them on the window or with **Add files…**:

- **Videos** (MP4, M4V, MOV, MKV, WebM, AVI, …) — play immediately. Until they can be aligned they play unsynchronized from 0:00 and are marked "not synced". New videos get a rotating label — **Self**, **Masterclass**, **Self**, … — shown on the tile badge and as the choreography table's column header. Click the badge to cycle Self ↔ Masterclass (a custom label returns to Self); **⋯ → Change label → Other…** sets any text. There is no separate video type. The ⋯ menu also sets the primary clock, per-video volume/mute, embedded closed captions, a replacement path for a missing file and removal from the workspace. Closed captions are extracted from the video's embedded subtitle stream (e.g. `mov_text`/`tx3g` in an M4V) into a WebVTT sidecar with ffmpeg and cached by video content hash; Chromium cannot display those in-container streams on its own. Files whose subtitles ffmpeg cannot convert simply leave **Show Closed Captions** disabled. The quick Mute button stays for one-click muting. Menus use Base UI primitives throughout, with keyboard navigation and hover submenus that close when the pointer leaves them.
- **MP3s** — the class's track audio. Once there are MP3s, every video is aligned to them automatically (one video at a time, progress at the bottom of its tile). Adding more MP3s later re-aligns videos, but only the new MP3s cost real work. An optional synced MP3 layer can play the active track: it is muted by default (volume 0.8), toggled with the **Mute** button in the choreography header, and follows seeks, pause and speed changes. One shared Volume slider in the choreography ⋯ menu controls that player across every track; the volume/mute persist in the workspace and are independent of video mute.
- **LRC files** — the choreography text. An LRC is paired with the MP3 that has the same file name (`05 - Squats.lrc` ↔ `05 - Squats.mp3`), wherever the files live. Names never affect matching or placement. The choreography header's ⋯ menu has the shared Volume and Mute controls, then every track: **Link to MP3** / **Link to LRC** for detached files, **Set File Path** for its MP3/LRC (keeping the label and manual alignments), and **Remove from workspace** (both files) or **Remove all**.

The primary ("clock") video is set from a video's ⋯ menu; it defaults to the first video and is saved in the workspace. The master clock runs on its timeline and every other video is mapped to it track by track through the MP3 timeline. Switching primary mid-playback pauses, remaps the current time onto the new reference when the same track exists there (otherwise 0:00), and clears the loop. Click a choreography line to seek all videos; **Loop block** repeats the current LRC block; there are ±5 s, previous/next track and 0.5–1.25× speed controls. The choreography tile's track table shows which MP3/LRC files are present and how each video matched each track (tracks that could not be matched are left out, never guessed).

Click a track's name in that table to jump the master player to that track's start; click the name of the track that is already playing to open the **alignment editor** (a track with no start yet opens the editor directly). The editor stacks every video on one shared timeline, with a video preview showing the chosen start frame; playing one starts every preview, with the others muted, and pausing returns them all to their start frames. Drag the highlighted span (or click the timeline; arrow keys nudge the selected lane by 0.1 s) to move where the song starts — the lane shows the change from its previous start, such as `+3.45 s`. **Save & reanalyze** reanalyzes only the videos you changed, searching the video audio from 10 s before the chosen start to 5 s past the song's length; a confident match may nudge the start slightly, otherwise your setting is used exactly. If the song's automatic match is already within that window, a small correction is kept exactly rather than snapping back to it; only the other videos' audio can nudge it. If the MP3 does not match at all, the other videos' already-aligned audio for that song is used as a fallback probe, and the result notes which video it matched through. **Reset** returns a video to automatic analysis. Corrections are stored in the workspace and survive Clear cache, Save copy and restart.

The workspace auto-saves and reopens on the next launch: file paths, video labels, primary clock, per-video volume/mute/captions and the one shared MP3 volume/mute setting all survive a restart. **New** clears it, **Open…** loads a workspace file and **Save copy…** writes one. Workspaces are **version 3 only**: an older file is not migrated — it is logged, discarded, and overwritten on the next change. Files are only ever read. Settings changes do not trigger re-analysis.

## How alignment works

`ffmpeg` decodes the video and each MP3 to 11.025 kHz mono WAV; `fpcalc -raw` gives the Chromaprint fingerprint series (one 32-bit item per ~0.124 s). Four probe windows from each track are slid over the whole video; probes that agree on the implied track start vote for it, and confidence comes from the bit-error rate and probe agreement. Fingerprint hits with a bit-error rate at or near random (≥ 0.46) are rejected. A normalized envelope cross-correlation is the fallback. Each confident match is placed at its own start, regardless of file name; starts must lie inside the video. Results are cached per (video, MP3) by content hash. A manual correction is applied on top and stored in the workspace instead of that cache.

Confidence thresholds (`src/analyzer/status.ts`): ≥ 0.5 ok, 0.3–0.5 low, below 0.3 omitted. The end-to-end test covers synthetic audio.

## Troubleshooting

The app writes `%APPDATA%\lmplayer\logs\main.log` (macOS: `~/Library/Application Support/lmplayer/logs/main.log`; Linux: `~/.config/lmplayer/logs/main.log`) with startup info, workspace and file changes, LRC/analysis stages and results, guided alignment, renderer output (prefixed `[ui]`), warnings and errors. Settings actions, missing files, rejected paths and failed MP3 playback are all logged there. `F12` / `Ctrl+Shift+I` toggles DevTools; `--devtools` opens them at launch.

## Development

```bash
pnpm install
pnpm dev          # build + run Electron
pnpm test         # unit tests
pnpm lint
pnpm typecheck

# end-to-end alignment test on synthetic audio (needs real binaries)
LMPLAYER_FFMPEG=/path/to/ffmpeg LMPLAYER_FPCALC=/path/to/fpcalc pnpm test
```

During development, the app looks for ffmpeg and fpcalc in the matching `resources/<platform>-<arch>/` directory (`resources/win/` on Windows), then directly in `resources/`, and finally on `PATH`. Fetch the bundled development binaries with `pnpm binaries:win`, `pnpm binaries:mac`, or `pnpm binaries:linux`.

## Windows build

```bash
pnpm dist:win     # downloads ffmpeg.exe + fpcalc.exe into resources/win, builds, writes dist/lmplayer-<version>-win-x64.zip
```

The zip is unpacked-and-run (`lmplayer.exe`); ffmpeg and fpcalc ship inside it. It is unsigned, so SmartScreen will warn. An NSIS installer needs Wine when cross-building on Linux, so only the zip is produced here.

## macOS build

```bash
pnpm dist:mac     # downloads macOS ffmpeg + fpcalc into resources/mac-{x64,arm64}, builds, writes dist/lmplayer-<version>-mac-<arch>.zip
```

Each zip contains `Les Mills Player.app/` with the executable at `Contents/MacOS/lmplayer` (renamed by `scripts/after-pack.mjs`, since electron-builder derives both names from one setting) and the matching-architecture ffmpeg and fpcalc in `Contents/Resources/bin/`. It is unsigned.

## Linux build

```bash
pnpm dist:linux   # downloads Linux ffmpeg + fpcalc for x64 and arm64, builds, writes dist/lmplayer-<version>-linux-<arch>.tar.gz
```

Each portable tarball contains the app directory with the matching-architecture ffmpeg and fpcalc in `resources/bin/`. The build is unsigned.

## Branding

`resources/logo.svg` is the logo (a tape reel with a play button, in the same coral `#ff7f50` accent as LM Lyrics). `pnpm icon` renders it to `resources/icon.png`, which electron-builder uses for the app icon.

## Layout

```
src/shared/    types, file classification, track pairing and workspace logic shared by main, preload and renderer
src/analyzer/  LRC parser, fingerprint/correlation matching, Analyzer job (ffmpeg + fpcalc)
src/cache/     content-hash-keyed feature, match, alignment and LRC cache in the Electron userData dir
src/sync/      master-clock mapping and drift correction (pure, tested)
src/electron/  main process, preload bridge, logging
src/renderer/  React UI
```
