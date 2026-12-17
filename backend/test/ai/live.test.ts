// Opt-in smoke tests against the installed CLIs (PLAN P3.12). They spend real model tokens and need
// a logged-in CLI, so they run only with IP_LIVE_AI_TESTS=1. Unit tests never touch the network.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ClaudeCliProvider } from '../../src/ai/claudeCliProvider'
import { CursorCliProvider } from '../../src/ai/cursorCliProvider'
import type { AiStreamEvent, InterviewerAiProvider } from '../../src/ai/types'

const enabled = process.env.IP_LIVE_AI_TESTS === '1'
const workspaces: string[] = []

afterAll(() => {
  for (const dir of workspaces) rmSync(dir, { recursive: true, force: true })
})

function newWorkspace(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ip-live-'))
  workspaces.push(dir)
  return dir
}

async function runSmokeTurn(
  provider: InterviewerAiProvider,
  label: string,
): Promise<AiStreamEvent[]> {
  const workspaceDir = newWorkspace()
  const systemPrompt = 'You are a terse test interviewer. Reply with exactly the word OK.'
  const providerSessionId = await provider.createProviderSession({
    interviewId: label,
    workspaceDir,
    systemPrompt,
  })
  const events: AiStreamEvent[] = []
  for await (const event of provider.streamTurn({
    interviewId: label,
    providerSessionId,
    workspaceDir,
    systemPrompt,
    userPrompt: 'Say OK.',
  })) {
    events.push(event)
  }
  await provider.disposeSession(label, workspaceDir)
  return events
}

describe.skipIf(!enabled)('live CLI smoke (IP_LIVE_AI_TESTS=1)', () => {
  it('claude streams a reply and completes the turn', async () => {
    const provider = new ClaudeCliProvider({ bin: process.env.IP_CLAUDE_BIN ?? 'claude' })
    const events = await runSmokeTurn(provider, `live-claude-${randomUUID()}`)
    expect(events.some((e) => e.type === 'text_delta')).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: 'turn_complete' })
  }, 180_000)

  it('cursor-agent streams a reply and completes the turn', async () => {
    const provider = new CursorCliProvider({
      bin: process.env.IP_CURSOR_AGENT_BIN ?? 'cursor-agent',
    })
    const events = await runSmokeTurn(provider, `live-cursor-${randomUUID()}`)
    expect(events.some((e) => e.type === 'text_delta')).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: 'turn_complete' })
  }, 180_000)
})
