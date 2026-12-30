import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import { captureInstallPrompt, installLink } from '@/pwa/install'
import { InstallScreen } from '@/screens/InstallScreen'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'

let root: Root
let host: HTMLDivElement

async function open(userAgent: string): Promise<void> {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  await act(async () => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <InstallScreen />
        </MemoryRouter>
      </I18nextProvider>,
    )
  })
}

const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))

beforeEach(async () => {
  await i18n.changeLanguage('el')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('/install', () => {
  it('opens on the steps of the device reading it, and lets the reader change it', async () => {
    await open(IPHONE)
    expect(host.textContent).toContain('Προσθήκη στην οθόνη Αφετηρίας')
    // The Google button is hidden in the installed iPhone app; the page has to say so first.
    expect(host.textContent).toContain('λογαριασμό με email και κωδικό')

    await act(async () => button('Android')?.click())
    expect(host.textContent).toContain('Στο Chrome, πάτα το μενού')
    expect(host.textContent).not.toContain('Προσθήκη στην οθόνη Αφετηρίας')
  })

  it('sends a reader inside a chat app to the real browser', async () => {
    await open(`${IPHONE} Instagram 300.0`)
    expect(host.textContent).toContain('Άνοιξε τη σελίδα στο Safari')
    expect(installLink()).toBe(`${window.location.origin}/install`)
  })

  it('offers the button only when the browser does, and says when it is done', async () => {
    captureInstallPrompt()
    await open(ANDROID)
    expect(button('Εγκατάσταση εφαρμογής')).toBeUndefined()

    const prompt = vi.fn(() => Promise.resolve())
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt }))
    })
    await act(async () => button('Εγκατάσταση εφαρμογής')?.click())
    expect(prompt).toHaveBeenCalledOnce()
    // The browser's event is single-use: a second tap would do nothing.
    expect(button('Εγκατάσταση εφαρμογής')).toBeUndefined()

    await act(async () => {
      window.dispatchEvent(new Event('appinstalled'))
    })
    expect(host.textContent).toContain('Η εφαρμογή είναι εγκατεστημένη')
  })
})
