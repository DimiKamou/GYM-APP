// Folds dist-preview/ into ONE html file that opens by double-click. A module script loaded by
// src= is refused over file:// (CORS), an inline one is not; root-absolute hrefs resolve to the
// filesystem root, so the manifest and icon links are dropped rather than left broken.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = 'dist-preview'
let html = readFileSync(join(dir, 'index.html'), 'utf8')

html = html.replace(/<script type="module" crossorigin src="\/([^"]+)"><\/script>/, (_, src) => {
  // A literal "</script" inside the bundle would end the inline element early.
  const js = readFileSync(join(dir, src), 'utf8').replace(/<\/script/gi, '<\\/script')
  return `<script type="module">${js}</script>`
})
html = html.replace(/<link rel="stylesheet" crossorigin href="\/([^"]+)">/, (_, href) =>
  `<style>${readFileSync(join(dir, href), 'utf8')}</style>`,
)
html = html.replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '')

if (/src="\/assets|href="\/assets/.test(html)) throw new Error('an asset was left un-inlined')
writeFileSync('TrainHub-preview.html', html)
console.log(`TrainHub-preview.html  ${(html.length / 1024).toFixed(0)} kB`)
