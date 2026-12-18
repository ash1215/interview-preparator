// The real whiteboard: Excalidraw, loaded the first time a design round opens (PLAN P9.1). The
// panel holds a `Board`, not Excalidraw, so tests give it a fake and this file stays out of jsdom.
//
// Excalidraw is uncontrolled here, like Monaco: it owns the drawing, and the panel reads it with
// `content()` when it is time to send. A change only tells the panel "something changed".
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { MAX_WHITEBOARD_ELEMENTS } from '@ip/shared'
import { buildSystemDesignLibrary } from './systemDesignLibrary'
import { WHITEBOARD_PNG_MAX_SIDE, type Board, type BoardContent, type BoardFactory } from './types'

/** Where the dev server and the build serve Excalidraw's fonts from (see `vite.config.ts`). */
export const EXCALIDRAW_ASSET_BASE = '/excalidraw-assets/'

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[]
  }
}

/** Base64 of the bytes, without a data-URL prefix. Done in slices: one call with a big array overflows. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const slice = 0x8000
  for (let i = 0; i < bytes.length; i += slice) {
    binary += String.fromCharCode(...bytes.subarray(i, i + slice))
  }
  return btoa(binary)
}

export const createExcalidrawBoard: BoardFactory = async (container, options) => {
  // Without this Excalidraw fetches its fonts from a public CDN. The app is meant to work offline.
  window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW_ASSET_BASE
  const mod = await import('@excalidraw/excalidraw')
  await import('@excalidraw/excalidraw/index.css')

  const listeners = new Set<() => void>()
  let api: ExcalidrawImperativeAPI | null = null
  let lastVersion: number | null = null
  const initial = options.initialElements ?? []

  const content = (): BoardContent => {
    if (!api) return { elements: [...initial], sceneVersion: 0 }
    const all = api.getSceneElementsIncludingDeleted()
    return {
      elements: api.getSceneElements().slice(0, MAX_WHITEBOARD_ELEMENTS) as unknown as Record<
        string,
        unknown
      >[],
      sceneVersion: mod.getSceneVersion(all),
    }
  }

  const libraryItems = buildSystemDesignLibrary((skeletons) =>
    mod.convertToExcalidrawElements(skeletons as never),
  )

  let resolveReady: () => void = () => {}
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  // Each board gets its own host element. React runs effects twice in development, so two boards
  // can be made for one container, and one's unmount must not clear the other's drawing.
  const host = document.createElement('div')
  host.style.width = '100%'
  host.style.height = '100%'
  container.appendChild(host)
  const root = createRoot(host)
  const renderBoard = (theme: 'light' | 'dark'): void => {
    root.render(
      createElement(mod.Excalidraw, {
        excalidrawAPI: (instance: ExcalidrawImperativeAPI) => {
          api = instance
          resolveReady()
        },
        initialData: {
          elements: initial as never,
          libraryItems: libraryItems as never,
          scrollToContent: initial.length > 0,
          appState: { viewBackgroundColor: '#ffffff' },
        },
        theme,
        autoFocus: false,
        name: 'whiteboard',
        UIOptions: {
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            saveAsImage: false,
            export: false,
            toggleTheme: false,
          },
        },
        onChange: (elements: readonly unknown[]) => {
          // Excalidraw also reports selection and scrolling. Only a changed drawing counts.
          const version = mod.getSceneVersion(elements as never)
          if (lastVersion === null) {
            lastVersion = version
            return
          }
          if (version === lastVersion) return
          lastVersion = version
          for (const listener of listeners) listener()
        },
      }),
    )
  }
  renderBoard(options.theme)
  await ready

  const board: Board = {
    content,
    async exportPng() {
      if (!api) return null
      const elements = api.getSceneElements()
      if (elements.length === 0) return null
      const blob = await mod.exportToBlob({
        elements,
        files: api.getFiles(),
        mimeType: 'image/png',
        maxWidthOrHeight: WHITEBOARD_PNG_MAX_SIDE,
        exportPadding: 16,
        appState: {
          exportBackground: true,
          viewBackgroundColor: '#ffffff',
          exportWithDarkMode: false,
        },
      })
      return bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
    },
    setTheme(theme) {
      // Same element, new `theme` prop: Excalidraw switches its interface and keeps the drawing.
      renderBoard(theme)
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      listeners.clear()
      api = null
      root.unmount()
      host.remove()
    },
  }
  return board
}
