import { promisify } from 'node:util'
import { execFile } from 'node:child_process'

const run = promisify(execFile)
const session = 'lazy-read-' + process.pid
export async function browser(...args) {
  return (
    await run('agent-browser', ['--session', session, ...args], {
      encoding: 'utf8',
      timeout: 20_000,
    })
  ).stdout.trim()
}

export async function evaluate(expression) {
  return JSON.parse(await browser('--json', 'eval', expression)).data.result
}

export function click(name) {
  return browser('find', 'role', 'button', 'click', '--name', name, '--exact')
}

export function selectedTheme(name) {
  return browser('wait', '--fn', `document.querySelector('[aria-label="Theme"] [aria-pressed=true]')
    ?.innerText.replace(/^Aa\\s*/, '') === ${JSON.stringify(name)}`)
}

export async function signIn(password) {
  await browser('wait', '[aria-label=Cloud], input[type=password]')
  if (await evaluate('!!document.querySelector("[aria-label=Cloud]")')) await click('Cloud')
  await browser('wait', 'input[type=password]')
  await browser('find', 'label', 'Password', 'fill', password)
  await browser('press', 'Enter')
  await browser('wait', 'input[type=url]')
}

export async function save(url) {
  await browser('find', 'label', 'Article URL', 'fill', url)
  await browser('press', 'Enter')
}

export function see(text) {
  return browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
}

export async function seedLegacyNote(text) {
  const title = text.split('\n')[0]
  const request = run('agent-browser', ['--session', session, 'eval', '--stdin'], { timeout: 20_000 })
  request.child.stdin.end(`new Promise((resolve, reject) => {
    const open = indexedDB.open('lazy-read')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['library', 'copies'], 'readwrite')
      const library = tx.objectStore('library')
      const previous = library.get('owner')
      previous.onsuccess = () => {
        const state = previous.result ?? { articles: [], expiresAt: 0, outbox: [] }
        const id = crypto.randomUUID()
        const html = ${JSON.stringify(text)}.split(/\\n+/).map(line => {
          const p = document.createElement('p')
          p.textContent = line
          return p.outerHTML
        }).join('')
        state.articles.unshift({ id, title: ${JSON.stringify(title)}, url: '', status: 'ready', createdAt: Date.now(),
          archived: false, upNext: null, progress: { paragraph: 0, version: 0 }, minutes: 1 })
        if (localStorage.getItem('session') !== 'local') state.outbox.push({ id, action: 'text', opId: crypto.randomUUID() })
        state.revision = (state.revision ?? 0) + 1
        library.put(state, 'owner')
        tx.objectStore('copies').put({ reading: { html, byline: '', language: '', images: [], frameBlocked: true }, images: {} }, id)
      }
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => {
        db.close()
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
        resolve(true)
      }
    }
  })`)
  await request
  await see(title)
}
