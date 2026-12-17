// Draws a Mermaid diagram for the UML tab. Mermaid is large, so it is loaded the first time a
// diagram is drawn; the editor, the home page and the other rounds never download it.
export type MermaidResult = { ok: true; svg: string } | { ok: false; error: string }

/** Renders `text` to SVG. `id` must be unique on the page. Never throws. */
export type MermaidRenderer = (
  id: string,
  text: string,
  theme: 'light' | 'dark',
) => Promise<MermaidResult>

export const renderMermaidLazy: MermaidRenderer = async (id, text, theme) => {
  try {
    const { default: mermaid } = await import('mermaid')
    // `strict` encodes HTML in labels and turns off click handlers: the diagram is the
    // candidate's own text, and the result is shown as an image below, where scripts do not run.
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
      suppressErrorRendering: true,
    })
    await mermaid.parse(text)
    const { svg } = await mermaid.render(id, text)
    return { ok: true, svg }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The diagram could not be drawn.'
    return { ok: false, error: message }
  }
}

/** An SVG as an image source. An SVG used as an image cannot run script or load other files. */
export const svgDataUrl = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

export const CLASS_DIAGRAM_TEMPLATE = `classDiagram
    class Order {
        +String id
        +place() bool
    }
    class Payment {
        <<interface>>
        +pay(amount) bool
    }
    Order --> Payment : uses
`

export const SEQUENCE_DIAGRAM_TEMPLATE = `sequenceDiagram
    participant Client
    participant Service
    Client->>Service: request()
    Service-->>Client: result
`
