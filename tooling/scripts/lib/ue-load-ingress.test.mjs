import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { createLoadIngress } from './ue-load-ingress.mjs'

const listen = async server => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port }
const call = (port, { localAddress, headers, method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: '/api/x?q=1', method, headers, ...(localAddress ? { localAddress } : {}) }, response => {
    let text = ''; response.setEncoding('utf8'); response.on('data', part => { text += part }); response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }))
  })
  request.once('error', reject); request.end(body)
})
async function withInstances(count, handler, work) {
  const instances = Array.from({ length: count }, (_, index) => http.createServer((request, response) => handler(index, request, response)))
  const ports = []; for (const instance of instances) ports.push(await listen(instance))
  const ingress = createLoadIngress(ports), port = await listen(ingress)
  try { await work(port, ports) } finally { for (const server of [ingress, ...instances]) { server.close(); server.closeAllConnections() } }
}

test('appends the real peer after whatever the caller claims, and passes the request and the answer through unchanged', async () => {
  await withInstances(1, (_index, request, response) => {
    let body = ''; request.on('data', part => { body += part }); request.on('end', () => {
      response.writeHead(201, { 'set-cookie': ['a=1', 'b=2'] }); response.end(JSON.stringify({ body, url: request.url, host: request.headers.host, from: request.headers['x-forwarded-for'] })) })
  }, async port => {
    const answer = await call(port, { method: 'POST', body: 'payload', headers: { host: 'app.example.test', 'x-forwarded-for': '203.0.113.9' } })
    assert.equal(answer.status, 201); assert.deepEqual(answer.headers['set-cookie'], ['a=1', 'b=2'])
    assert.deepEqual(JSON.parse(answer.text), { body: 'payload', url: '/api/x?q=1', host: 'app.example.test', from: '203.0.113.9, 127.0.0.1' })
    assert.equal(JSON.parse((await call(port)).text).from, '127.0.0.1')
  })
})
test('spreads waiting requests over every instance', async () => {
  const seen = [0, 0, 0], waiting = []
  await withInstances(3, (index, _request, response) => { seen[index] += 1; waiting.push(response); if (waiting.length === 9) for (const item of waiting) item.end('ok') }, async port => {
    await Promise.all(Array.from({ length: 9 }, () => call(port)))
    assert.deepEqual(seen, [3, 3, 3])
  })
})
test('reports an unreachable instance as a failure and never invents an answer', async () => {
  const closed = http.createServer(), port = await listen(closed); closed.close(); await once(closed, 'close')
  const ingress = createLoadIngress([port]), at = await listen(ingress)
  try { assert.equal((await call(at)).status, 502) } finally { ingress.close(); ingress.closeAllConnections() }
})
test('refuses a missing, repeated or privileged instance port', () => {
  for (const ports of [[], [3000, 3000], [80], [Number.NaN]]) assert.throws(() => createLoadIngress(ports), /DISTINCT_INSTANCE_PORTS_REQUIRED/)
})
test('separate loopback addresses arrive as separate callers', { skip: process.platform !== 'linux' && 'only Linux answers on all of 127.0.0.0/8 without configuration' }, async () => {
  await withInstances(1, (_index, request, response) => response.end(request.headers['x-forwarded-for']), async port => {
    assert.deepEqual([(await call(port, { localAddress: '127.0.1.1' })).text, (await call(port, { localAddress: '127.0.1.2' })).text], ['127.0.1.1', '127.0.1.2'])
  })
})
