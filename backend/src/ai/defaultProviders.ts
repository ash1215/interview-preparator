// The providers a normal server run uses. Tests build their own registry with mocks instead.
import type { Config } from '../../config/default'
import { ClaudeCliProvider } from './claudeCliProvider'
import { CursorCliProvider } from './cursorCliProvider'
import { AiProviderRegistry } from './registry'

export function createDefaultProviders(config: Pick<Config, 'claudeBin' | 'cursorAgentBin'>) {
  return new AiProviderRegistry()
    .register(new ClaudeCliProvider({ bin: config.claudeBin }))
    .register(new CursorCliProvider({ bin: config.cursorAgentBin }))
}
