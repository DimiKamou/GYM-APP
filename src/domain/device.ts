/**
 * Which install steps to show first on `/install`.
 *
 * A guess, never a gate: the page lets the reader pick another device, because a user agent is
 * whatever the browser says it is.
 */

export type InstallDevice = 'ios' | 'android' | 'desktop'

export function installDevice(userAgent: string, maxTouchPoints = 0): InstallDevice {
  if (/android/i.test(userAgent)) return 'android'
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios'
  // An iPad introduces itself as a Mac; no Mac has a touch screen.
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios'
  return 'desktop'
}

/**
 * The browser inside a chat or social app. It cannot install anything, and links to this page
 * travel through exactly those apps, so the page has to say "open it in Safari / Chrome".
 */
export function isInAppBrowser(userAgent: string): boolean {
  if (/FBAN|FBAV|FB_IAB|Instagram|Viber|Messenger|; wv\)/i.test(userAgent)) return true
  // Every real browser on iOS names Safari; a bare web view does not.
  return /iphone|ipad|ipod/i.test(userAgent) && !/safari/i.test(userAgent)
}
