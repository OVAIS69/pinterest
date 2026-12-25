import { spawnSync } from "node:child_process";

let cached: boolean | null = null;

export const ffmpegPath = () => process.env.FFMPEG_PATH || "ffmpeg";

/** True if an ffmpeg binary can be run. Used to turn HLS-only (streaming playlist) videos into a single MP4. */
export function hasFfmpeg(): boolean {
  if (cached !== null) return cached;
  try {
    cached = spawnSync(ffmpegPath(), ["-version"], { timeout: 5000 }).status === 0;
  } catch {
    cached = false;
  }
  return cached;
}
