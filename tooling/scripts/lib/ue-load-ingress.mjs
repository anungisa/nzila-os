/**
 * Loopback ingress for the enterprise load programme: one address in front of several application instances, as in the deployed
 * environment. Like the deployed ingress it appends the address the connection really comes from to X-Forwarded-For, and it sends
 * each request to the instance with the fewest open requests. It changes nothing else and stores nothing.
 *
 * node ue-load-ingress.mjs <port> <instance port,instance port,…>
 */
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export function createLoadIngress(instancePorts) {
  if (!Array.isArray(instancePorts) || !instancePorts.length || instancePorts.some(port => !Number.isInteger(port) || port < 1024 || port > 65535)
    || new Set(instancePorts).size !== instancePorts.length) throw new Error('DISTINCT_INSTANCE_PORTS_REQUIRED')
  const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity })
  const instances = instancePorts.map(port => ({ port, open: 0 }))
  let turn = 0
  const next = () => {
    const least = Math.min(...instances.map(item => item.open))
    for (;;) { const candidate = instances[turn++ % instances.length]; if (candidate.open === least) return candidate }
  }
  const server = http.createServer((incoming, outgoing) => {
    const peer = String(incoming.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    const supplied = incoming.headers['x-forwarded-for']
    const instance = next()
    instance.open += 1
    let counted = true
    const release = () => { if (counted) { counted = false; instance.open -= 1 } }
    const forwarded = http.request({ agent, host: '127.0.0.1', port: instance.port, method: incoming.method, path: incoming.url,
      headers: { ...incoming.headers, 'x-forwarded-for': supplied ? supplied + ', ' + peer : peer } }, response => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers)
      response.once('error', () => outgoing.destroy())
      response.pipe(outgoing)
    })
    forwarded.once('error', () => {
      release()
      // The caller sees a failed request, never a fabricated answer of the application.
      if (outgoing.headersSent) outgoing.destroy(); else outgoing.writeHead(502).end()
    })
    outgoing.once('close', () => { release(); if (!outgoing.writableFinished) forwarded.destroy() })
    incoming.once('error', () => forwarded.destroy())
    incoming.pipe(forwarded)
  })
  server.keepAliveTimeout = 65_000
  server.once('close', () => agent.destroy())
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [port, instances] = process.argv.slice(2)
  const server = createLoadIngress((instances ?? '').split(',').map(Number))
  server.listen(Number(port), '127.0.0.1')
  process.once('SIGTERM', () => { server.close(); server.closeAllConnections(); process.exit(0) })
}
