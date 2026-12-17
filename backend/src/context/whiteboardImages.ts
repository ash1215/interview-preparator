// Whiteboard pictures: checked on the way in, stored next to the interview, and read back for the
// AI (DESIGN §7.1, PLAN P9.5, P9.6). The browser draws the picture; the server never trusts it.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { writeFileAtomic } from '../ai/common'
import type { TurnAttachment } from '../ai/types'
import type { InterviewFs } from '../storage/interviewFs'
import { WHITEBOARD_IMAGE_FILE } from './promptAssembler'

/** Decoded size cap. The wire format already limits the base64 text to about this. */
export const MAX_WHITEBOARD_PNG_BYTES = 7_500_000
/** The browser draws at most 1280 px wide; anything much larger is not from us. */
export const MAX_WHITEBOARD_PIXELS = 4096

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export interface DecodedPng {
  bytes: Buffer
  width: number
  height: number
}

/** The picture, or `null` when it is not a PNG of a sensible size. */
export function decodeWhiteboardPng(base64: string): DecodedPng | null {
  if (base64 === '' || !BASE64.test(base64)) return null
  const bytes = Buffer.from(base64, 'base64')
  // 8 signature bytes, then the IHDR chunk: length, "IHDR", width, height.
  if (bytes.length < 33 || bytes.length > MAX_WHITEBOARD_PNG_BYTES) return null
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (width < 1 || height < 1 || width > MAX_WHITEBOARD_PIXELS || height > MAX_WHITEBOARD_PIXELS) {
    return null
  }
  return { bytes, width, height }
}

/** The file name for one version of the scene. The same scene always gives the same name. */
export function whiteboardImageName(sceneVersion: number): string {
  return `whiteboard-v${Math.max(0, Math.trunc(sceneVersion))}.png`
}

/** Saves the picture under the interview's `.context` folder. Returns its path inside the interview. */
export async function saveWhiteboardPng(
  interviewFs: InterviewFs,
  interviewId: string,
  sceneVersion: number,
  png: DecodedPng,
): Promise<string> {
  const { contextDir } = interviewFs.ensure(interviewId)
  const name = whiteboardImageName(sceneVersion)
  await writeFileAtomic(path.join(contextDir, name), png.bytes)
  return `.context/${name}`
}

/** Reads a stored picture. `null` when the file is gone or the stored path is not one of ours. */
export async function readWhiteboardImage(
  interviewFs: InterviewFs,
  interviewId: string,
  relpath: string,
): Promise<Buffer | null> {
  const name = /^\.context\/(whiteboard-v\d+\.png)$/.exec(relpath)?.[1]
  if (!name) return null
  try {
    return await readFile(path.join(interviewFs.paths(interviewId).contextDir, name))
  } catch {
    return null
  }
}

/** The picture as an attachment for the AI, and the stable copy a file-reading provider opens. */
export async function whiteboardAttachment(
  interviewFs: InterviewFs,
  interviewId: string,
  relpath: string,
): Promise<TurnAttachment | null> {
  const bytes = await readWhiteboardImage(interviewFs, interviewId, relpath)
  if (!bytes) return null
  const { contextDir } = interviewFs.paths(interviewId)
  await writeFileAtomic(path.join(contextDir, WHITEBOARD_IMAGE_FILE), bytes)
  return {
    kind: 'image',
    mimeType: 'image/png',
    base64Data: bytes.toString('base64'),
    fileName: WHITEBOARD_IMAGE_FILE,
  }
}
