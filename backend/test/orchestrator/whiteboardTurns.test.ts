// The whiteboard in a design round: its text description in the turn, the picture that goes to
// the AI only when the board changed, and what is stored for the report.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseRoundConfig, type WorkspacePatch } from '@ip/shared'
import { interviewInput } from '../db/helpers'
import { FakeClock, ManualScheduler } from '../support/manualScheduler'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients } from '../support/wsClient'

let t: TestBackend

afterEach(async () => {
  closeAllClients()
  await t?.close()
})

/** The smallest thing the server accepts as a PNG: signature, an IHDR chunk with the size, padding. */
function fakePng(width = 1280, height = 720, fill = 0): string {
  const bytes = Buffer.alloc(64, fill)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes.toString('base64')
}

const rect = (id: string, x: number, label: string) => [
  { id, type: 'rectangle', x, y: 0, width: 100, height: 60, isDeleted: false },
  {
    id: `${id}-t`,
    type: 'text',
    text: label,
    containerId: id,
    x: x + 10,
    y: 10,
    width: 60,
    height: 20,
    isDeleted: false,
  },
]

function board(sceneVersion: number, ...labels: string[]): WorkspacePatch {
  return {
    whiteboardElements: labels.flatMap((label, i) => rect(`b${i}`, i * 300, label)),
    whiteboardSceneVersion: sceneVersion,
  }
}

let seq = 0
function say(
  client: WsClient,
  text: string,
  options: { patch?: WorkspacePatch; png?: string } = {},
): void {
  client.send({
    type: 'chat.send',
    clientTurnId: `w-${++seq}`,
    text,
    ...(options.patch ? { patch: options.patch } : {}),
    ...(options.png ? { whiteboardPngBase64: options.png } : {}),
  })
}

async function hldInterview(provider = 'claude-cli'): Promise<{ id: string; client: WsClient }> {
  t = await startTestBackend({ now: new FakeClock().now, scheduler: new ManualScheduler() })
  const id = t.repos.interviews.create(
    interviewInput({
      roundType: 'hld',
      config: parseRoundConfig('hld', {}),
      currentPhase: 'requirements',
      providerSessionId: '',
      aiProviderId: provider,
    }),
  ).id
  t.repos.turns.append({
    interviewId: id,
    role: 'interviewer',
    inputMode: 'text',
    contentText: 'Welcome.',
  })
  const client = new WsClient(t, id)
  await client.expect('session.state')
  return { id, client }
}

const turnsOf = () => t.claude.turns

describe('the whiteboard in a turn', () => {
  it('describes the board as components and connections, and says what changed since the last turn', async () => {
    const { client } = await hldInterview()

    say(client, 'Here is a start', { patch: board(1, 'Client', 'API') })
    await client.expect('ai.turn_complete')
    const first = turnsOf()[0]?.userPrompt ?? ''
    expect(first).toContain('<whiteboard status="added" scene_version="1">')
    expect(first).toContain('[n1] box: "Client"')
    expect(first).toContain('[n2] box: "API"')
    expect(first).not.toContain('<changes>')

    say(client, 'Added a database', { patch: board(2, 'Client', 'API', 'Orders DB') })
    await client.expect('ai.turn_complete')
    const second = turnsOf()[1]?.userPrompt ?? ''
    expect(second).toContain('<whiteboard status="modified" scene_version="2">')
    expect(second).toContain('+ Added component: [n3] "Orders DB"')

    say(client, 'No change')
    await client.expect('ai.turn_complete')
    expect(turnsOf()[2]?.userPrompt).toContain('<whiteboard status="unchanged" scene_version="2"/>')
  })

  it('sends a picture only when the board changed', async () => {
    const { client } = await hldInterview()

    say(client, 'first', { patch: board(1, 'Client'), png: fakePng(1280, 720, 1) })
    await client.expect('ai.turn_complete')
    const first = turnsOf()[0]
    expect(first?.attachments).toHaveLength(1)
    expect(first?.attachments?.[0]).toMatchObject({
      kind: 'image',
      mimeType: 'image/png',
      fileName: 'whiteboard-latest.png',
    })
    expect(first?.userPrompt).toContain('<whiteboard_visual file=".context/whiteboard-latest.png">')

    // Same board, no new picture: nothing is attached and no visual is mentioned.
    say(client, 'second')
    await client.expect('ai.turn_complete')
    expect(turnsOf()[1]?.attachments).toBeUndefined()
    expect(turnsOf()[1]?.userPrompt).not.toContain('whiteboard_visual')

    // The same scene sent again with a picture is still not new.
    say(client, 'third', { png: fakePng(1280, 720, 1) })
    await client.expect('ai.turn_complete')
    expect(turnsOf()[2]?.attachments).toBeUndefined()

    // A changed board with a picture is attached again.
    say(client, 'fourth', { patch: board(2, 'Client', 'API'), png: fakePng(1280, 720, 2) })
    await client.expect('ai.turn_complete')
    expect(turnsOf()[3]?.attachments).toHaveLength(1)
  })

  it('gives the Cursor provider the same picture and writes it where its prompt points', async () => {
    const { id, client } = await hldInterview('cursor-cli')
    say(client, 'look', { patch: board(4, 'Client'), png: fakePng(800, 600, 7) })
    await client.expect('ai.turn_complete')
    const turn = t.cursor.turns[0]
    expect(turn?.attachments?.[0]?.fileName).toBe('whiteboard-latest.png')
    // Cursor reads files, so its prompt must tell it to open the saved picture.
    expect(turn?.userPrompt).toContain('Open that file and look at it before you answer.')
    const copy = path.join(t.interviewFs.paths(id).contextDir, 'whiteboard-latest.png')
    expect(existsSync(copy)).toBe(true)
    expect(
      readFileSync(copy).equals(Buffer.from(turn?.attachments?.[0]?.base64Data ?? '', 'base64')),
    ).toBe(true)
  })

  it('stores the picture with the snapshot and keeps it for later snapshots of the same scene', async () => {
    const { id, client } = await hldInterview()
    say(client, 'one', { patch: board(3, 'Client'), png: fakePng() })
    await client.expect('ai.turn_complete')
    say(client, 'two')
    await client.expect('ai.turn_complete')
    say(client, 'three', { patch: board(4, 'Client', 'API') })
    await client.expect('ai.turn_complete')

    const snapshots = t.repos.snapshots.listByInterview(id)
    const paths = snapshots.map((s) => s.whiteboardImageRelpath)
    expect(paths).toContain('.context/whiteboard-v3.png')
    // The board changed in the last turn and no new picture came with it.
    expect(paths[paths.length - 1]).toBeNull()
    expect(existsSync(path.join(t.interviewFs.paths(id).contextDir, 'whiteboard-v3.png'))).toBe(
      true,
    )
  })

  it('ignores a picture that is not a PNG of a sensible size, and still answers from the text', async () => {
    const { client } = await hldInterview()
    say(client, 'text only', {
      patch: board(1, 'Client'),
      png: Buffer.from('definitely not a png, just some text that is long enough').toString(
        'base64',
      ),
    })
    await client.expect('ai.turn_complete')
    expect(turnsOf()[0]?.attachments).toBeUndefined()
    expect(turnsOf()[0]?.userPrompt).toContain('[n1] box')

    say(client, 'huge', { patch: board(2, 'Client'), png: fakePng(20_000, 20_000) })
    await client.expect('ai.turn_complete')
    expect(turnsOf()[1]?.attachments).toBeUndefined()
  })

  it('ignores a picture when the board is empty', async () => {
    const { id, client } = await hldInterview()
    say(client, 'nothing drawn', { png: fakePng() })
    await client.expect('ai.turn_complete')
    expect(turnsOf()[0]?.attachments).toBeUndefined()
    expect(
      t.repos.snapshots.listByInterview(id).every((s) => s.whiteboardImageRelpath === null),
    ).toBe(true)
  })

  it('attaches the picture again when a failed turn is retried', async () => {
    t = await startTestBackend({
      now: new FakeClock().now,
      scheduler: new ManualScheduler(),
      reply: (_params, index) =>
        index === 0 ? { chunks: ['x'], failAfterChunks: 0 } : { chunks: ['Hello.'] },
    })
    const id = t.repos.interviews.create(
      interviewInput({
        roundType: 'hld',
        config: parseRoundConfig('hld', {}),
        currentPhase: 'requirements',
        providerSessionId: '',
      }),
    ).id
    t.repos.turns.append({
      interviewId: id,
      role: 'interviewer',
      inputMode: 'text',
      contentText: 'Welcome.',
    })
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'draw', { patch: board(1, 'Client'), png: fakePng() })
    await client.expect('error')
    client.send({ type: 'chat.retry' })
    await client.expect('ai.turn_complete')
    expect(turnsOf()).toHaveLength(2)
    expect(turnsOf()[1]?.attachments).toHaveLength(1)
    expect(turnsOf()[1]?.userPrompt).toContain('<whiteboard status="added"')
  })

  it('derives the stored topology text from the scene, so a client cannot supply its own', async () => {
    const { id, client } = await hldInterview()
    say(client, 'draw', { patch: board(1, 'Client') })
    await client.expect('ai.turn_complete')
    const state = t.backend.orchestrator.workspaces.get(id)
    expect(state.whiteboardTopologyText).toContain('[n1] box: "Client"')
  })
})
