async function fillShell() {
  const cache = await caches.open(cacheName)
  const saved = new Set((await cache.keys()).map(request => request.url))
  const missing = Object.entries(files)
    .filter(([path]) => !saved.has(location.origin + path))
    .map(([path, integrity]) => new Request(path, { cache: 'reload', integrity }))
  if (missing.length) await cache.addAll(missing)
}

self.addEventListener('install', event => {
  event.waitUntil(fillShell())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('lazy-read-shell-') && name !== cacheName) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('message', event => {
  if (event.data !== 'check-shell') return
  event.waitUntil(fillShell().then(
    () => event.ports[0].postMessage(true),
    () => event.ports[0].postMessage(false),
  ))
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin ||
      url.search || !Object.hasOwn(files, url.pathname)) return
  event.respondWith(caches.match(request, { cacheName }).then(hit => hit || fetch(request)))
})
