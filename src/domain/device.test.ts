import { describe, expect, it } from 'vitest'

import { installDevice, isInAppBrowser } from '@/domain/device'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const IPHONE_VIEW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'
const PIXEL = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const PIXEL_VIEW = 'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

describe('installDevice', () => {
  it('tells the three apart', () => {
    expect(installDevice(IPHONE, 5)).toBe('ios')
    expect(installDevice(PIXEL, 5)).toBe('android')
    expect(installDevice(WINDOWS, 0)).toBe('desktop')
  })

  it('knows an iPad that calls itself a Mac from a Mac', () => {
    expect(installDevice(MAC, 5)).toBe('ios')
    expect(installDevice(MAC, 0)).toBe('desktop')
  })

  it('leaves a Windows laptop with a touch screen a computer', () => {
    expect(installDevice(WINDOWS, 10)).toBe('desktop')
  })
})

describe('isInAppBrowser', () => {
  it('catches web views and social apps, and no real browser', () => {
    expect(isInAppBrowser(IPHONE_VIEW)).toBe(true)
    expect(isInAppBrowser(PIXEL_VIEW)).toBe(true)
    expect(isInAppBrowser(`${IPHONE} Instagram 300.0`)).toBe(true)
    for (const ua of [IPHONE, PIXEL, MAC, WINDOWS]) expect(isInAppBrowser(ua)).toBe(false)
  })
})
