import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initTheme } from './stores/themeStore'
import './styles.css'

// One CSS file per theme in styles/themes/. Loading them all means a new theme is just a new file.
import.meta.glob('./styles/themes/*.css', { eager: true })
initTheme()

const queryClient = new QueryClient()
const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing #root element in index.html')

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
