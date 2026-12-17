import { copyFileSync, existsSync, readFileSync, writeFileSync } from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { getLicenseFileText } from "generate-license-file";

// Builds resources/ACKNOWLEDGEMENTS.txt: one file with every third-party notice the
// shipped app needs. It combines the bundled media tools (FFmpeg, Chromaprint), Electron
// and the production npm dependencies, and electron-builder copies it into each archive.
// Run with `pnpm licenses`; `pnpm build` does it too.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const output = path.join(root, "resources", "ACKNOWLEDGEMENTS.txt");

const mediaLicenses = [
  { file: "resources/licenses/ffmpeg-lgpl.txt", tool: "FFmpeg 9.0.2 (LGPL 2.1 or later)" },
  { file: "resources/licenses/chromaprint.txt", tool: "Chromaprint 1.6.2 (LGPL 2.1 or later)" },
];
for (const { file } of mediaLicenses) {
  if (!existsSync(path.join(root, file))) {
    throw new Error(`${file} is missing. Run \`pnpm binaries:mac\` (or \`pnpm binaries:win\`) first.`);
  }
}

const electronPackage = JSON.parse(readFileSync(path.join(root, "node_modules", "electron", "package.json"), "utf8"));
const electronLicense = readFileSync(path.join(root, "node_modules", "electron", "LICENSE"), "utf8").trim();

// Chromium's notices are HTML and far too large to inline; ship them next to the app.
const chromiumNotices = [
  path.join(root, "node_modules", "electron", "dist", "LICENSES.chromium.html"),
  path.join(root, "node_modules", "electron", "dist", "Electron.app", "Contents", "Resources", "LICENSES.chromium.html"),
].find((file) => existsSync(file));
const chromiumNoticesTarget = path.join(root, "resources", "licenses", "LICENSES.chromium.html");
if (chromiumNotices !== undefined) {
  copyFileSync(chromiumNotices, chromiumNoticesTarget);
} else if (!existsSync(chromiumNoticesTarget)) {
  throw new Error("Could not find LICENSES.chromium.html in the installed electron package.");
}

const rule = "=".repeat(78);
const thin = "-".repeat(78);

let text = "";
text += `${rule}\n${pkg.build?.productName ?? pkg.name} — Acknowledgements\n${rule}\n\n`;
text += `${pkg.build?.productName ?? pkg.name} ${pkg.version}\n`;
text += `${pkg.build?.copyright ?? `Copyright © ${new Date().getFullYear()} ${pkg.author}`}\n\n`;
text += "This file lists the third-party software distributed with or used by this app,\n";
text += "together with the license each project grants. The same information is shown in\n";
text += "the app under About.\n\n";

text += `${thin}\nBundled media tools\n${thin}\n\n`;
text += "ffmpeg and fpcalc are separate programs. The app runs them as child processes and\n";
text += "does not link against them, so their licenses do not extend to this app's code.\n\n";
for (const { file, tool } of mediaLicenses) {
  text += `--- ${tool} ---\n\n${readFileSync(path.join(root, file), "utf8").trim()}\n\n`;
}
text += "FFmpeg source: https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz\n";
text += "FFmpeg build used on macOS: https://github.com/gunnaringe/ffmpeg-lgpl/releases/tag/9.0.2-3\n";
text += "Chromaprint source: https://github.com/acoustid/chromaprint/releases/tag/v1.6.2\n\n";

text += `${thin}\nElectron\n${thin}\n\n`;
text += `Electron ${electronPackage.version}, MIT License.\n\n`;
text += "Electron bundles Chromium. The Chromium license and its third-party notices are\n";
text += "shipped with this app as LICENSES.chromium.html, next to this file.\n";
text += "Electron source: https://github.com/electron/electron\n\n";
text += `${electronLicense}\n\n`;

text += `${thin}\nJavaScript dependencies\n${thin}\n\n`;
text += await getLicenseFileText(path.join(root, "package.json"), { lineEnding: "lf" });

writeFileSync(output, `${text.trimEnd()}\n`);
console.log(`Wrote ${path.relative(root, output)} (${(text.length / 1024).toFixed(0)} KiB)`);
