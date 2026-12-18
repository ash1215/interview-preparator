import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { THEMES, THEME_STORAGE_KEY } from '../../frontend/src/theme/themes'
import { sendChat, startInterview } from './helpers'

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
)

/** The value of a token in a theme's CSS file, as `#rrggbb`. */
function tokenOf(themeId: string, token: string): string {
  const css = readFileSync(
    fileURLToPath(new URL(`../../frontend/src/styles/themes/${themeId}.css`, import.meta.url)),
    'utf8',
  )
  const value = new RegExp(`--${token}:\\s*(#[0-9a-fA-F]{6});`).exec(css)?.[1]
  if (!value) throw new Error(`--${token} not found in ${themeId}.css`)
  return value.toLowerCase()
}

const toRgb = (hex: string): string => {
  const n = (i: number): number => Number.parseInt(hex.slice(i, i + 2), 16)
  return `rgb(${n(1)}, ${n(3)}, ${n(5)})`
}

async function pickTheme(page: Page, label: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Theme' }).selectOption({ label })
}

/** axe-core's colour-contrast check on the page as it is drawn right now. */
async function contrastViolations(page: Page): Promise<string[]> {
  await page.evaluate(axeSource)
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            c: Document,
            o: object,
          ) => Promise<{
            violations: { nodes: { target: string[]; any: { message: string }[] }[] }[]
          }>
        }
      }
    ).axe
    const result = await axe.run(document, {
      runOnly: { type: 'rule', values: ['color-contrast'] },
    })
    return result.violations.flatMap((v) =>
      v.nodes.map((n) => `${n.target.join(' ')}: ${n.any.map((a) => a.message).join('; ')}`),
    )
  })
}

test.describe('themes', () => {
  test('the picker repaints the page, and the choice survives a reload', async ({ page }) => {
    await page.goto('/')
    await pickTheme(page, 'Synthwave')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'synthwave')
    await expect(page.locator('body')).toHaveCSS(
      'background-color',
      toRgb(tokenOf('synthwave', 'bg')),
    )

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'synthwave')
    await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue('synthwave')

    await pickTheme(page, 'Clean teal')
    await expect(page.locator('body')).toHaveCSS('background-color', toRgb(tokenOf('teal', 'bg')))
  })

  test('"System" follows the operating system, and an explicit theme does not', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await pickTheme(page, 'Christmas')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas')
  })

  test('the first paint already has the saved theme (no flash of the wrong one)', async ({
    page,
  }) => {
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, 'sunset'),
      [THEME_STORAGE_KEY],
    )
    // Stop the app's own script from running, so only index.html's inline script can have set it.
    await page.route('**/src/main.tsx*', (route) =>
      route.fulfill({ body: '', contentType: 'text/javascript' }),
    )
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sunset')
  })

  test('the code editor takes the colours of the theme, live', async ({ page }) => {
    await startInterview(page, 'DSA / coding')
    const background = page.locator('.monaco-editor .monaco-editor-background').first()
    await expect(background).toBeVisible()
    for (const id of ['synthwave', 'teal', 'christmas']) {
      const theme = THEMES.find((t) => t.id === id)
      await pickTheme(page, theme?.label ?? id)
      await expect(background).toHaveCSS('background-color', toRgb(tokenOf(id, 'surface')))
    }
  })

  test('the whiteboard follows the scheme of the theme, live', async ({ page }) => {
    await startInterview(page, 'High-level design')
    const board = page.locator('.excalidraw').first()
    await expect(board).toBeVisible()
    await pickTheme(page, 'Christmas')
    await expect(board).toHaveClass(/theme--dark/)
    await pickTheme(page, 'Mint')
    await expect(board).not.toHaveClass(/theme--dark/)
  })

  for (const theme of THEMES) {
    test(`${theme.label}: no colour-contrast violations on the home page, a DSA interview and its report`, async ({
      page,
    }) => {
      await page.addInitScript(
        ([key, id]) => window.localStorage.setItem(key as string, id as string),
        [THEME_STORAGE_KEY, theme.id],
      )
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Interview Preparator' })).toBeVisible()
      expect(await contrastViolations(page), 'home page').toEqual([])

      await startInterview(page, 'DSA / coding')
      await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible()
      expect(await contrastViolations(page), 'DSA interview').toEqual([])

      // The report: scorecard, signal chips and the replay.
      await sendChat(page, 'I think I am done.')
      page.once('dialog', (dialog) => void dialog.accept())
      await page.getByRole('button', { name: 'End interview' }).click()
      await page.waitForURL(/\/report$/)
      await expect(page.getByTestId('replay-turn').first()).toBeVisible()
      expect(await contrastViolations(page), 'report').toEqual([])
    })
  }
})
