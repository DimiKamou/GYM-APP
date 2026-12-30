/**
 * Installing the web app from a button, where the browser allows one.
 *
 * Chrome and Edge fire `beforeinstallprompt` once, soon after load — usually before the reader
 * has reached `/install` — so it is caught at start-up and kept. Safari and Firefox never fire
 * it: there the page's written steps are the only way.
 */

import { useSyncExternalStore } from 'react'

import { isNative, publicOrigin } from '@/native/platform'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
}

type InstallState = 'installed' | 'ready' | 'manual'

let offered: InstallPromptEvent | null = null
let justInstalled = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** True when this very window is the installed app, not a tab of the browser it came from. */
export function runsInstalled(): boolean {
  if (isNative) return true
  if (typeof window === 'undefined') return false
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true
  return window.matchMedia?.('(display-mode: standalone)')?.matches ?? false
}

function snapshot(): InstallState {
  if (justInstalled || runsInstalled()) return 'installed'
  return offered ? 'ready' : 'manual'
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, snapshot, () => 'manual')
}

/** Opens the browser's own install dialog. Its event is single-use, whatever the answer. */
export async function promptInstall(): Promise<void> {
  const event = offered
  offered = null
  try {
    await event?.prompt()
  } catch {
    // Refused by the browser. The written steps are still on the page.
  }
  notify()
}

export function captureInstallPrompt(): void {
  if (isNative || typeof window === 'undefined') return
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    offered = event as InstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    offered = null
    justInstalled = true
    notify()
  })
}

/**
 * The address to hand out, or null where there is none: a store build made without
 * `VITE_PUBLIC_ORIGIN` only knows the phone's own `localhost`.
 */
export function installLink(): string | null {
  const origin = publicOrigin()
  if (!origin || (isNative && /\/\/localhost(:|$)/.test(origin))) return null
  return `${origin}/install`
}
