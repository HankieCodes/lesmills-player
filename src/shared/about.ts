/** Everything the About screen shows, filled in by the main process. */
export interface AboutInfo {
  name: string;
  version: string;
  copyright: string;
  electron: string;
  chromium: string;
  node: string;
  platform: string;
  arch: string;
  /** Full contents of ACKNOWLEDGEMENTS.txt, or null when the build did not include it. */
  acknowledgements: string | null;
}

export const PRODUCT_NAME = "Les Mills Player";

/** The third-party components worth naming on the About screen; ACKNOWLEDGEMENTS.txt has the full texts. */
export const THIRD_PARTY_NOTICES = [
  { name: "FFmpeg", version: "9.0.2", license: "LGPL 2.1 or later", role: "Decodes video and MP3 audio while aligning tracks" },
  { name: "Chromaprint (fpcalc)", version: "1.6.2", license: "LGPL 2.1 or later", role: "Audio fingerprinting used to find each track's start" },
  { name: "Electron", version: "30.x", license: "MIT", role: "Desktop runtime; bundles Chromium (BSD-style licenses)" },
  { name: "React", version: "18", license: "MIT", role: "User interface" },
  { name: "Base UI", version: "1.x", license: "MIT", role: "Accessible menus, dialogs and sliders" },
] as const;
