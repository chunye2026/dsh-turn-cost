/** Tiny CDP client for the temporary headless Chrome used during verification. */
const port = process.env.DSH_CDP_PORT ?? '9222'
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const target = targets.find(item => item.type === 'page' && item.url.startsWith('http://127.0.0.1:3080'))
if (!target) {
  console.error('DSH page target not found:', targets.map(item => `${item.type} ${item.url}`))
  process.exit(1)
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true })
  ws.addEventListener('error', reject, { once: true })
})
let nextId = 1
const pending = new Map()
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (message.id === undefined) return
  const entry = pending.get(message.id)
  if (!entry) return
  pending.delete(message.id)
  if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
  else entry.resolve(message.result)
})
function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
const expression = process.env.DSH_CDP_EXPR
  ? Buffer.from(process.env.DSH_CDP_EXPR, 'base64').toString('utf8')
  : process.argv[2] ?? 'document.title'
const result = await send('Runtime.evaluate', {
  expression,
  awaitPromise: true,
  returnByValue: true,
  userGesture: true,
  timeout: 30000,
})
if (result.exceptionDetails) {
  console.error(JSON.stringify(result.exceptionDetails, null, 2))
  process.exitCode = 1
} else if (result.result?.value !== undefined) {
  console.log(typeof result.result.value === 'string' ? result.result.value : JSON.stringify(result.result.value, null, 2))
} else {
  console.log(JSON.stringify(result, null, 2))
}
ws.close()
