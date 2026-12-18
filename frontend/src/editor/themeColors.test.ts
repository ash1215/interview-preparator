import { describe, expect, it } from 'vitest'
import { cssColorToHex } from './themeColors'

describe('cssColorToHex', () => {
  it('reads hex in three forms and drops any alpha', () => {
    expect(cssColorToHex(' #1D2127 ')).toBe('#1d2127')
    expect(cssColorToHex('#fa0')).toBe('#ffaa00')
    expect(cssColorToHex('#11223344')).toBe('#112233')
  })

  it('reads the rgb() form a browser reports for a computed colour', () => {
    expect(cssColorToHex('rgb(29, 33, 39)')).toBe('#1d2127')
    expect(cssColorToHex('rgba(255, 0, 128, 0.5)')).toBe('#ff0080')
    expect(cssColorToHex('rgb(1 2 3)')).toBe('#010203')
  })

  it('says null for anything else', () => {
    expect(cssColorToHex('')).toBeNull()
    expect(cssColorToHex('transparent')).toBeNull()
    expect(cssColorToHex('rgb(300, 0, 0)')).toBeNull()
    expect(cssColorToHex('linear-gradient(red, blue)')).toBeNull()
  })
})
