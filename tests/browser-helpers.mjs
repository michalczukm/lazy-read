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

export async function saveText(text) {
  await click('Plain text')
  await browser('find', 'label', 'Article text', 'fill', text)
  await click('Save')
  await browser('wait', 'input[type=url]')
  await see(text.split('\n')[0])
}
