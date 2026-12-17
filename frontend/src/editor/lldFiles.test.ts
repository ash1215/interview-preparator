import { describe, expect, it } from 'vitest'
import { fileNameProblem, languageForPath, newFileContent } from './lldFiles'
import { svgDataUrl } from './mermaid'

describe('languageForPath', () => {
  it.each([
    ['Garage.java', 'java'],
    ['garage.py', 'python'],
    ['Garage.ts', 'typescript'],
    ['main.go', 'go'],
    ['a.hpp', 'cpp'],
    ['lib.rs', 'rust'],
    ['notes.md', 'markdown'],
    ['README', 'plaintext'],
    ['data.csv', 'plaintext'],
    ['UPPER.PY', 'python'],
  ])('%s is %s', (path, language) => {
    expect(languageForPath(path)).toBe(language)
  })
})

describe('fileNameProblem', () => {
  const existing = ['Garage.java', 'Ticket.java']

  it('accepts a plain new name', () => {
    expect(fileNameProblem('Spot.java', existing)).toBeNull()
    expect(fileNameProblem('  Spot.java  ', existing)).toBeNull()
  })

  it.each([
    ['', /Give the file a name/],
    ['   ', /Give the file a name/],
    ['src/Spot.java', /one folder/],
    ['../Spot.java', /one folder/],
    ['.hidden', /start with a dot/],
    ['has space.java', /letters, digits/],
    ['back\\slash.java', /letters, digits/],
    ['Garage.java', /already exists/],
    ['IpLldRunner.java', /used by the test runner/],
    ['__lld_runner__.py', /used by the test runner/],
    ['ip_tests.txt', /used by the test runner/],
    ['ip_stress.txt', /used by the test runner/],
  ])('refuses "%s"', (name, message) => {
    expect(fileNameProblem(name, existing)).toMatch(message)
  })

  it('stops at the file limit', () => {
    const many = Array.from({ length: 30 }, (_, i) => `F${i}.java`)
    expect(fileNameProblem('One.java', many)).toMatch(/at most 30 files/)
  })
})

describe('newFileContent', () => {
  it('gives a Java file its class and leaves other files empty', () => {
    expect(newFileContent('Spot.java')).toBe('public class Spot {\n}\n')
    expect(newFileContent('spot.py')).toBe('')
    expect(newFileContent('my-file.java')).toBe('')
  })
})

describe('svgDataUrl', () => {
  it('encodes the markup so it cannot end the URL early', () => {
    const url = svgDataUrl('<svg viewBox="0 0 1 1"><text>a & b</text></svg>')
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(url).not.toContain('<')
    expect(decodeURIComponent(url.split(',')[1] ?? '')).toContain('a & b')
  })
})
