import type { Config } from '../../config/default'
import { LocalSubprocessRunner } from './localSubprocessRunner'
import { PistonRunner } from './pistonRunner'
import { CodeRunnerRegistry } from './registry'

/** The runners the app ships with. The local one is registered only when the user chose it. */
export function createDefaultRunners(config: Config): CodeRunnerRegistry {
  const piston = new PistonRunner({ baseUrl: config.pistonUrl })
  if (config.codeRunner === 'local') {
    return new CodeRunnerRegistry([new LocalSubprocessRunner(), piston], 'local')
  }
  return new CodeRunnerRegistry([piston], 'piston')
}
