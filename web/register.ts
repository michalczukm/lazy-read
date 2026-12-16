let registering: Promise<ServiceWorkerRegistration> | undefined

async function checkShell(port: MessagePort) {
  const service = navigator.serviceWorker
  let worker = service.controller
  if (!worker) {
    registering ??= service.register('/sw.js').finally(() => {
      registering = undefined
    })
    await registering
    worker = (await service.ready).active
  }
  worker?.postMessage('check-shell', [port])
}

export function shellReady(): Promise<boolean> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return Promise.resolve(false)
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel()
    function finish(ready: boolean) {
      port1.close()
      clearTimeout(timer)
      resolve(ready)
    }
    const timer = setTimeout(() => finish(false), 10_000)
    port1.onmessage = event => finish(event.data === true)
    checkShell(port2).catch(() => finish(false))
  })
}

void shellReady()
