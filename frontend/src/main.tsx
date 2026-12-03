import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyTv } from './shared/settings'
import { recoverFocus } from './shared/focus'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './shared/query'
import { lang } from './shared/i18n'

document.documentElement.lang = lang
applyTv()
recoverFocus()

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
