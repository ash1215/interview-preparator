// An automated accessibility scan for component tests (PLAN P11.8). It runs axe-core on a rendered
// tree and returns one readable line per violation, so a failing test says what to fix.
//
// It scans the whole document, so page-level rules (one main landmark, one h1, content inside
// landmarks) apply. Rules switched off, and why:
//   - color-contrast: jsdom has no stylesheet or layout.
//   - label-content-name-mismatch: draws text on a canvas to detect icon fonts.
//   - document-title, html-has-lang: a component test renders into a bare document; the title is
//     set by RouteFocus (tested in App.test.tsx) and the lang by index.html (tested there too).
//
// One known jsdom-only finding is filtered out: the resize handles between panels (react-
// resizable-panels) get `aria-valuenow` from measured layout, and jsdom has none, so axe reports
// "aria-required-attr" on them. A scan of the running app in a real browser does not report it.
import axe from 'axe-core'

export async function axeViolations(root: Document | Element = document): Promise<string[]> {
  const results = await axe.run(root, {
    rules: {
      'color-contrast': { enabled: false },
      'label-content-name-mismatch': { enabled: false },
      'document-title': { enabled: false },
      'html-has-lang': { enabled: false },
    },
    resultTypes: ['violations'],
  })
  const violations = results.violations
    .map((v) => ({
      ...v,
      nodes:
        v.id === 'aria-required-attr'
          ? v.nodes.filter((n) => !/resize-handle/.test(n.html))
          : v.nodes,
    }))
    .filter((v) => v.nodes.length > 0)
  return violations.map((v) => {
    const where = v.nodes
      .slice(0, 3)
      .map((n) => n.target.join(' '))
      .join(' | ')
    return `${v.id} (${v.impact ?? 'n/a'}): ${v.help} — ${where}`
  })
}
