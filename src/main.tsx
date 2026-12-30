import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from '@/App'
import { captureInstallPrompt } from '@/pwa/install'
import { registerServiceWorker } from '@/pwa/serviceWorker'
import { registerLiveUpdates } from '@/native/liveUpdate'
import { registerNativeLinks } from '@/native/links'
import { router } from '@/router'

// Fonts first (an @font-face order nothing depends on), then reset, then tokens: the theme
// files must win on `body`, and the reset's `:focus-visible` outline resolves `--th-accent`
// from the tokens either way.
import '@/styles/fonts.css'
import '@/styles/reset.css'
import '@/styles/tokens.css'

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('#root is missing from index.html')

// Before the first render: the browser offers the install once, and early.
captureInstallPrompt()

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

registerServiceWorker()
registerLiveUpdates()
registerNativeLinks((to, options) => router.navigate(to, options))
