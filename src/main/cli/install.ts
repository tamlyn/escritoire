import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { terminalRequestOsc } from '../../shared/screen'
import script from './escritoire.sh?raw'

/**
 * Writes the `escritoire` command into a directory under `dataDir` and returns
 * it, for terminals to put on their PATH. Written at startup rather than
 * shipped as a file so it is executable however the app was packaged.
 */
export async function installCli(dataDir: string): Promise<string> {
  const binDir = join(dataDir, 'bin')
  const path = join(binDir, 'escritoire')
  await mkdir(binDir, { recursive: true })
  await writeFile(path, script.replaceAll('@OSC@', String(terminalRequestOsc)))
  await chmod(path, 0o755)
  return binDir
}
