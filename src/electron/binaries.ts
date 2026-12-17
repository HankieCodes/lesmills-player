import { existsSync } from "fs";
import * as path from "path";

export type BinaryName = "ffmpeg" | "fpcalc";

export interface BinaryPathOptions {
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
  platform: NodeJS.Platform;
  arch: string;
}

export function resolveBinaryPath(name: BinaryName, options: BinaryPathOptions): string {
  const fileName = `${name}${options.platform === "win32" ? ".exe" : ""}`;
  if (options.isPackaged) return path.join(options.resourcesPath, "bin", fileName);

  const resourcesDir = path.join(options.appPath, "resources");
  const platformDir =
    options.platform === "win32"
      ? "win"
      : options.platform === "darwin"
        ? `mac-${options.arch}`
        : options.platform === "linux"
          ? `linux-${options.arch}`
          : undefined;
  const platformBinary = platformDir ? path.join(resourcesDir, platformDir, fileName) : undefined;

  if (platformBinary && existsSync(platformBinary)) return platformBinary;

  const resourcesBinary = path.join(resourcesDir, fileName);
  return existsSync(resourcesBinary) ? resourcesBinary : fileName;
}