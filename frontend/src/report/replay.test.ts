import { describe, expect, it } from 'vitest'
import { makeSnapshot, makeTurn } from '../test/fakes'
import { changedPaths, finalSnapshot, previousSnapshot, snapshotForTurn } from './replay'

const v1 = makeSnapshot('s1', 1, 'a\n')
const v2 = makeSnapshot('s2', 2, 'a\nb\n')
const snapshots = [v1, v2]
// 0 interviewer, 1 candidate (saw v1), 2 interviewer, 3 candidate (saw v2), 4 interviewer
const turns = [
  makeTurn(0),
  makeTurn(1, { snapshotId: 's1' }),
  makeTurn(2),
  makeTurn(3, { snapshotId: 's2' }),
  makeTurn(4),
]

describe('snapshotForTurn', () => {
  it('shows what the candidate had when they sent their message', () => {
    expect(snapshotForTurn(turns, snapshots, 1)?.id).toBe('s1')
    expect(snapshotForTurn(turns, snapshots, 3)?.id).toBe('s2')
  })

  it('shows an interviewer reply the state it was written against', () => {
    expect(snapshotForTurn(turns, snapshots, 2)?.id).toBe('s1')
    expect(snapshotForTurn(turns, snapshots, 4)?.id).toBe('s2')
  })

  it('has nothing before the first candidate message', () => {
    expect(snapshotForTurn(turns, snapshots, 0)).toBeNull()
  })

  it('ignores a snapshot id the replay does not have', () => {
    const odd = [makeTurn(0), makeTurn(1, { snapshotId: 'gone' })]
    expect(snapshotForTurn(odd, snapshots, 1)).toBeNull()
  })

  it('does not depend on the order the turns arrive in', () => {
    expect(snapshotForTurn([...turns].reverse(), snapshots, 2)?.id).toBe('s1')
  })
})

describe('finalSnapshot, previousSnapshot and changedPaths', () => {
  it('finds the last state', () => {
    expect(finalSnapshot(snapshots)?.id).toBe('s2')
    expect(finalSnapshot([])).toBeNull()
  })

  it('finds the state before one', () => {
    expect(previousSnapshot(snapshots, v2)?.id).toBe('s1')
    expect(previousSnapshot(snapshots, v1)).toBeNull()
  })

  it('names the files that changed, counting every file of the first state', () => {
    expect([...changedPaths(v1, v2)]).toEqual(['solution.py'])
    expect([...changedPaths(v2, v2)]).toEqual([])
    expect([...changedPaths(null, v1)]).toEqual(['solution.py'])
  })
})
