import assert from 'node:assert/strict'
import { browser, click, evaluate, save, seedLegacyNote, see, selectedTheme } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { assertLinksOnly, html, illustrated, illustration, page, prepared, publisher } from './publisher.mjs'

const requests = []
let app = await serve(publisher(url => {
  requests.push(url.pathname)
  return new Response(null, { status: 404 })
}))

async function loseResponse() {
  await evaluate(`(() => {
    const send = window.fetch
    window.fetch = async (...args) => {
      const result = await send(...args)
      if (args[0] === '/api/import' && JSON.parse(args[1].body).article?.title === 'Early snow') {
        window.fetch = send
        throw new Error('Lost response')
      }
      return result
    }
  })()`)
}

async function preview(password = app.password) {
  await click('Enable cloud sync')
  await browser('find', 'label', 'Password', 'fill', password)
  await click('Preview transfer')
}

try {
  const owner = await login(app)
  await owner.post('/api/theme', { active: 'dracula', preferredDark: 'dracula', version: 0, opId: crypto.randomUUID() })
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await seedLegacyNote(['Early snow', 'Read <b>this</b> before winter.',
    ...Array.from({ length: 60 }, (_, i) => 'Day ' + i + '. The valley is covered in snow.')].join('\n'))
  await see('Available offline')
  const id = await evaluate('document.querySelector("main li").dataset.id')
  await click('Early snow')
  await browser('wait', 'article .prose p')
  await evaluate('document.fonts.ready.then(() => true)')
  await evaluate('scrollBy(0, document.querySelectorAll(".prose p")[11].getBoundingClientRect().top - 70)')
  await browser('wait', '--fn', 'scrollY > 0')
  await browser('reload')
  await browser('wait', 'input[type=url]')
  await click('Settings')
  assert.match(await browser('snapshot', '-i'), /Enable cloud sync/)
  await click('Nord')
  await preview('wrong')
  await see('Incorrect password')
  assert.equal(await evaluate(`(() => {
    const field = document.querySelector('input[type=password]')
    return field.ariaInvalid === 'true' && document.getElementById(field.getAttribute('aria-describedby'))?.innerText.includes('Incorrect password')
  })()`), true)
  await browser('find', 'label', 'Password', 'fill', 'edited')
  assert.doesNotMatch(await browser('get', 'text', 'dialog'), /Incorrect password/)
  await click('Cancel')
  await preview()
  await see('1 to add')
  assert.deepEqual((await owner.library()).articles, [])
  await selectedTheme('Nord')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /MCP clients|Sign out/)
  await click('Cancel')
  await browser('wait', '--fn', 'document.body.innerText.includes("Enable cloud sync")')
  await selectedTheme('Nord')
  assert.equal((await owner.theme()).active, 'dracula')
  assert.equal(await evaluate('fetch("/api/library").then(r => r.status)'), 401)
  await preview()
  await see('1 to add')
  await loseResponse()
  await click('Transfer and sync')
  await see('Check your connection')
  assert.match(await browser('get', 'text', 'dialog'), /Local library/)
  assert.match(await browser('get', 'text', 'main'), /Early snow/)
  assert.equal((await owner.library()).articles.length, 1)
  await click('Preview transfer')
  await see('0 to add to Cloud · 1 match')
  await click('Transfer and sync')
  await see('Cloud library')
  await selectedTheme('Dracula')
  const { articles } = await owner.library()
  assert.equal(articles.length, 1)
  assert.equal(articles[0].id, id)
  assert.equal(articles[0].url, '')
  const reading = await (await owner.get('/api/articles/' + id)).json()
  assert.ok(reading.html.startsWith('<p>Early snow</p><p>Read &lt;b&gt;this&lt;/b&gt; before winter.</p>'))
  assert.equal(reading.progress.paragraph, 12)
  await owner.post('/api/shortcut/key')
  const photo = await app.seedLegacy('https://publisher.test/gone')
  await owner.post('/api/organize', { action: 'archive', id: photo.id })
  await browser('network', 'route', '**/api/media/**', '--abort')
  assert.match(await browser('snapshot', '-i'), /Stop syncing on this device/)
  await click('Stop syncing on this device')
  await click('Keep local copy')
  await see('Download incomplete')
  assert.match(await browser('get', 'text', 'dialog'), /Cloud library/)
  await browser('network', 'unroute')
  await click('Keep local copy')
  await see('Local library')
  await selectedTheme('Dracula')
  await click('Close settings')
  assert.equal(await evaluate('fetch("/api/library").then(r => r.status)'), 401)
  assert.deepEqual(await (await owner.get('/api/shortcut/key')).json(), { active: true })
  await seedLegacyNote('This device only')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('This device only')
  await click('Early snow')
  await browser('wait', '--fn', 'Math.abs(document.querySelectorAll(".prose p")[11]?.getBoundingClientRect().top - 80) < 1')
  await browser('reload')
  await see('This device only')
  await click('Archive')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.deepEqual(requests, [])
  await browser('set', 'offline', 'off')
  await click('Back')
  await click('Inbox')
  await see('This device only')
  assert.equal((await owner.library()).articles.length, 2)
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => !r.name.includes("/api/"))'))
  for (const [articleId, archived] of [[id, false], [photo.id, true]]) {
    const removed = await owner.post('/api/organize', { action: 'delete', id: articleId, confirmed: true, archived })
    assert.equal(removed.status, 200)
  }
  await click('Settings')
  await preview()
  await see('Transfer preview')
  assert.match(await browser('get', 'text', 'dialog'), /Deleted in Cloud/)
  await browser('set', 'viewport', '430', '844')
  assert.ok(await evaluate('[...document.querySelectorAll("fieldset label")].every(label => label.getBoundingClientRect().height >= 48)'))
  await evaluate(`[...document.querySelectorAll('fieldset')].find(el => el.innerText.includes('Early snow'))
    .querySelector('input[value=device]').click()`)
  await evaluate(`[...document.querySelectorAll('fieldset')].find(el => el.innerText.includes('Seasons in the valley'))
    .querySelector('input[value=cloud]').click()`)
  await loseResponse()
  await click('Transfer and sync')
  await see('Check your connection')
  await click('Preview transfer')
  await see('Transfer preview')
  assert.equal(await browser('get', 'count', 'dialog fieldset'), '1')
  await browser('click', 'fieldset input[value=cloud]')
  await click('Transfer and sync')
  await see('Cloud library')
  const restored = (await owner.library()).articles
  assert.deepEqual(restored.map(a => a.title).sort(), ['Early snow', 'This device only'])
  assert.notEqual(restored.find(a => a.title === 'Early snow').id, id)
  console.log('Transfer cancellation, retry, device-only disconnect and Cloud deletion choices passed.')
} finally {
  await browser('close')
  await app.close()
}

let changed = false
let gone = false
app = await serve(publisher(url => {
  requests.push(url.pathname)
  if (url.pathname === '/cloud') return html(page('Cloud only', '<p>The river is quiet today.</p>'))
  if (gone) return new Response(null, { status: 404 })
  if (url.pathname === '/new') return html(illustrated.replaceAll('Seasons in the valley', 'Fresh snow'))
  if (url.pathname === '/reading' && !changed) return html(page('Winter', '<p>Snow fell last night in the valley.</p>'))
  if (url.pathname === '/notes') return html(page('Travel notes', '<p>The road winds down the hill.</p>'))
  if (url.pathname === '/trail') {
    const trail = page('Trail', Array.from({ length: 60 }, (_, i) =>
      '<p>Day ' + i + '. The longest trail is open.</p>').join(''))
    return html(changed ? trail.replace('Jo Smith', 'Anna Nowak').replace('lang="en"', 'lang="pl"') : trail)
  }
  return illustration(url)
}))
try {
  const owner = await login(app)
  const url = path => 'https://publisher.test/' + path
  const cloud = {}
  for (const path of ['cloud', 'notes', 'reading', 'trail']) {
    await owner.post('/api/articles', { url: url(path) })
    cloud[path] = await prepared(owner, url(path))
  }
  await owner.post('/api/priorities', { ids: [cloud.cloud.id, cloud.notes.id], version: 0 })
  await owner.post('/api/articles/' + cloud.reading.id + '/progress', { base: 0, paragraph: 1 })
  await owner.post('/api/articles/' + cloud.notes.id + '/progress', { base: 0, paragraph: 1 })
  changed = true
  await browser('--args', '--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', app.url)
  await browser('set', 'viewport', '320', '720')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  for (const [path, title] of [
    ['reading?utm_source=news#first', 'Seasons in the valley'], ['notes', 'Travel notes'], ['trail', 'Trail'], ['new', 'Fresh snow'],
  ]) {
    await save(url(path))
    await see(title)
    await click('Actions for ' + title)
    await click(path === 'notes' ? 'Archive article' : 'Add to Up next')
    await browser('wait', '--fn', '!document.querySelector("dialog")')
  }
  await click('Trail')
  await browser('wait', 'article .prose p')
  await evaluate('document.fonts.ready.then(() => true)')
  await evaluate('scrollBy(0, document.querySelectorAll(".prose p")[11].getBoundingClientRect().top - 70)')
  await browser('wait', 'nav.tucked')
  await browser('reload')
  await see('Fresh snow')
  gone = true
  requests.length = 0
  await evaluate(`(() => {
    const send = window.fetch
    window.imports = []
    window.fetch = (...args) => {
      if (args[0] === '/api/import') window.imports.push(JSON.parse(args[1].body))
      return send(...args)
    }
  })()`)
  await click('Settings')
  await preview()
  await see('Transfer preview')
  assert.match(await browser('get', 'text', 'dialog'), /4 on this device · 4 in Cloud/)
  assert.match(await browser('get', 'text', 'dialog'), /1 to add to Cloud · 3 matches/)
  assert.equal(await browser('get', 'count', 'dialog fieldset'), '1')
  assert.match(await browser('get', 'text', 'dialog fieldset'), /Different location.*Travel notes/s)
  assert.equal(await evaluate('document.querySelector("dialog button[type=submit]").disabled'), true)
  async function resolve() {
    await browser('focus', 'fieldset input[value=device]')
    await browser('press', 'Space')
    await browser('focus', 'dialog button[type=submit]:enabled')
    await browser('press', 'Enter')
  }
  const priorities = await (await owner.get('/api/priorities')).json()
  await owner.post('/api/priorities', { ids: [...priorities.ids].reverse(), version: priorities.version })
  await resolve()
  await see('Preview the transfer again')
  assert.match(await browser('get', 'text', 'dialog'), /Local library/)
  assert.equal((await owner.library()).articles.find(a => a.id === cloud.reading.id).title, 'Winter')
  await click('Preview transfer')
  await see('Transfer preview')
  await resolve()
  await see('Cloud library')
  const { articles } = await owner.library()
  assert.equal(articles.length, 5)
  assert.deepEqual(articles.filter(a => a.upNext !== null).sort((a, b) => a.upNext - b.upNext).map(a => a.title),
    ['Winter', 'Trail', 'Fresh snow', 'Cloud only'])
  const reading = articles.find(a => a.id === cloud.reading.id)
  assert.equal(reading.progress.paragraph, 1)
  const notes = articles.find(a => a.id === cloud.notes.id)
  assert.equal(notes.archived, true)
  assert.equal(notes.progress.paragraph, 1)
  assert.equal(notes.contentVersion, cloud.notes.contentVersion)
  const trail = articles.find(a => a.id === cloud.trail.id)
  assert.equal(trail.progress.paragraph, 12)
  const imports = await evaluate('window.imports')
  assert.equal(imports.length, 3)
  const added = imports.find(body => body.article)
  assert.equal(added.article.url, url('new'))
  assert.equal(added.reading, null)
  assert.deepEqual(added.images, {})
  assert.ok(imports.find(body => body.merge?.id === trail.id).remainingMinutes > 0)
  assert.doesNotMatch(JSON.stringify(imports), /replace|html|byline|local-media|valley.png|Early summer|longest trail/)
  assert.ok(articles.every(article => article.linkOnly))
  await assertLinksOnly(app)
  for (const article of articles) assert.equal((await owner.get('/api/articles/' + article.id)).status, 404)
  await click('Close settings')
  await browser('wait', '--fn', '(document.body.innerText.match(/Available offline/g) ?? []).length === 4')
  assert.deepEqual(requests, ['/cloud'])
  assert.equal(await browser('get', 'attr', `[id="${reading.id}"]`, 'aria-label'), 'Seasons in the valley')
  await click('Settings')
  await click('Stop syncing on this device')
  await evaluate(`localStorage.setItem('position:${reading.id}', JSON.stringify({
    pending: true, paragraph: 2, version: ${reading.progress.version}, remainingMinutes: 1
  }))`)
  await click('Keep local copy')
  await see('Local library')
  const synced = (await owner.library()).articles.find(article => article.id === reading.id)
  assert.equal(synced.progress.paragraph, 2)
  assert.equal(synced.remainingMinutes, 1)
  await click('Close settings')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Fresh snow')
  for (const title of ['Seasons in the valley', 'Fresh snow']) {
    await click(title)
    await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
    await see('Early summer')
    await click('Back')
  }
  await click('Trail')
  await browser('wait', '--fn', 'Math.abs(document.querySelectorAll(".prose p")[11]?.getBoundingClientRect().top - 80) < 1')
  assert.match(await browser('get', 'text', 'article'), /Anna Nowak/)
  assert.equal(await browser('get', 'attr', 'article', 'lang'), 'pl')
  console.log('Link transfers preserve device copies, illustrations, reading progress and Up next after the publisher disappears.')
} finally {
  await browser('close')
  await app.close()
}
