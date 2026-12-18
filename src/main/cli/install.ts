import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { terminalRequestOsc } from '../../shared/screen'
import script from './escritoire.sh?raw'

/**
 * Writes the `escritoire` command, and its short name `esc`, into a directory
 * under `dataDir` and returns it, for terminals to put on their PATH. Written
 * at startup rather than shipped as a file so it is executable however the
 * app was packaged.
 */
export async function installCli(dataDir: string): Promise<string> {
  const binDir = join(dataDir, 'bin')
  await mkdir(binDir, { recursive: true })
  for (const name of ['escritoire', 'esc']) {
    const path = join(binDir, name)
    await writeFile(path, script.replaceAll('@OSC@', String(terminalRequestOsc)))
    await chmod(path, 0o755)
  }
  return binDir
}
