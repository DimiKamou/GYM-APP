import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/** White behind the code in both themes: a camera reads dark-on-light, not the reverse. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const src = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    // Four modules of white all round, in pixels: without it a camera loses the code's edge on
    // the dark theme.
    return qr.createDataURL(6, 24)
  }, [text])
  return (
    <img
      src={src}
      alt={label}
      width={220}
      height={220}
      style={{ alignSelf: 'center', imageRendering: 'pixelated', background: '#fff', borderRadius: 8 }}
    />
  )
}
