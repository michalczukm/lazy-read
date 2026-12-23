import assert from 'node:assert/strict'
import { browser, click, evaluate, save, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { html, page, publisher } from './publisher.mjs'

const requests = []
const chart = (width, color) => `<svg width="${width}" height="120" viewBox="0 0 ${width} 120" aria-hidden="true">
  <style>text { fill: red }</style>
  <rect x="10" y="10" width="70" height="90" style="fill:${color}"/>
  <path d="M10 100 L90 20" fill="none" stroke="#222"/>
  <text x="10" y="115" font-size="12">October</text>
</svg>`
const source = page('Weekly report', `<p>Before the diagram.</p>
  <figure><div role="img" aria-label="Weekly totals rose from 20 to 70.">
    ${chart(600, '#444')}${chart(300, 'var(--fig-focal)')}
  </div><figcaption>Figure A. Weekly totals</figcaption></figure>
  <p>After the diagram.</p>`)
let old = true
const app = await serve(publisher(url => {
  requests.push(url.pathname)
  if (url.pathname === '/report') return html(source)
  if (url.pathname === '/saved') {
    const saved = source.replaceAll('Weekly report', 'Earlier report')
    return html(old ? saved.replace('role="img"', '') : saved)
  }
  return new Response(null, { status: 404 })
}))
try {
  await browser('--args', '--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', app.url)
  await browser('set', 'viewport', '390', '844')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await save('https://publisher.test/saved')
  await see('Available offline')
  await click('Earlier report')
  await see('After the diagram.')
  assert.equal(await browser('get', 'count', 'article figure img'), '0')
  await click('Back')
  old = false
  await click('Actions for Earlier report')
  await click('Download images')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await save('https://publisher.test/report')
  await see('Weekly report')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Available offline')
  await click('Earlier report')
  await browser('wait', '--fn', 'document.querySelector("article figure img")?.naturalWidth > 0')
  await click('Back')
  await click('Weekly report')
  await see('After the diagram.')
  assert.equal(await browser('get', 'count', 'article figure img'), '1')
  await browser('wait', '--fn', 'document.querySelector("article figure img").naturalWidth > 0')
  const result = await evaluate(`(() => {
    const img = document.querySelector("article figure img")
    const canvas = document.createElement('canvas')
    canvas.width = 300
    canvas.height = 120
    const ctx = canvas.getContext("2d")
    ctx.drawImage(img, 0, 0, 300, 120)
    return { alt: img.alt, ratio: img.naturalWidth / img.naturalHeight,
      local: img.src.startsWith('blob:'), bar: [...ctx.getImageData(25, 30, 1, 1).data] }
  })()`)
  assert.equal(result.alt, 'Weekly totals rose from 20 to 70.')
  assert.equal(result.ratio, 2.5)
  assert.ok(result.local && result.bar[0] > result.bar[1])
  assert.equal(await browser('get', 'count', 'article :is(svg, script, iframe)'), '0')
  assert.match(await browser('get', 'text', 'article'), /Before the diagram.*Figure A.*After the diagram/s)
  assert.deepEqual(requests.filter(path => path !== '/favicon.ico'), ['/saved', '/saved', '/report'])
  console.log('The phone chart and its accessible description survived an offline reload.')
} finally {
  await browser('close')
  await app.close()
}
