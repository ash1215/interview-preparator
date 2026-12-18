// The ports screen has no theme picker: it follows the system and repeats the app's Light and Dark
// token values. This fails when the two drift apart.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8')

/** `--name: value;` pairs in a block of CSS. */
function tokens(css) {
  const found = {}
  for (const match of css.matchAll(/--([a-z-]+):\s*([^;]+);/g)) found[match[1]] = match[2].trim()
  return found
}

const ports = read('../renderer/ports.css')
const darkStart = ports.indexOf('@media (prefers-color-scheme: dark)')
const portsLight = tokens(ports.slice(0, darkStart))
const portsDark = tokens(ports.slice(darkStart))
const appLight = tokens(read('../../frontend/src/styles/themes/light.css'))
const appDark = tokens(read('../../frontend/src/styles/themes/dark.css'))

describe('ports screen colours', () => {
  it('uses the app Light theme values in light mode', () => {
    for (const [name, value] of Object.entries(portsLight)) {
      assert.equal(value, appLight[name], `--${name} (light)`)
    }
  })

  it('uses the app Dark theme values in dark mode', () => {
    assert.ok(Object.keys(portsDark).length > 0)
    for (const [name, value] of Object.entries(portsDark)) {
      assert.equal(value, appDark[name], `--${name} (dark)`)
    }
  })

  it('has a dark value for every light value, so no colour stays light in dark mode', () => {
    assert.deepEqual(
      Object.keys(portsDark).sort(),
      Object.keys(portsLight)
        .filter((n) => n !== 'color-scheme')
        .sort(),
    )
  })

  it('writes no colour of its own outside the token blocks', () => {
    const rest = ports.replace(/:root \{[^}]*\}/g, '').replace(/@media[^{]*\{\s*\}/g, '')
    assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(rest), false)
  })
})
