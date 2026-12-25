import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * electron-builder afterPack hook: ensure the bundled macOS `psb` CLI wrapper
 * carries POSIX executable permissions before DMG / ZIP archiving runs.
 */
export default function afterPack(context) {
  if (context?.electronPlatformName !== 'darwin') {
    return;
  }
  const appOutDir = context?.appOutDir;
  if (typeof appOutDir !== 'string' || appOutDir.length === 0) {
    return;
  }
  const psbBin = join(appOutDir, 'LightStudio.app', 'Contents', 'Resources', 'bin', 'psb');
  if (existsSync(psbBin)) {
    chmodSync(psbBin, 0o755);
  }
}
