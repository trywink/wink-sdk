import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../../../web/packages/web')
const { outbox } = await import(pathToFileURL(resolve(root, 'transport/outbox.mjs')))
const { movieSeconds } = await import(pathToFileURL(resolve(root, 'transport/mp4-duration.mjs')))
const { identity } = await import(pathToFileURL(resolve(root, 'sealed/suite.mjs')))
const random=n=>crypto.getRandomValues(new Uint8Array(n))
async function actor(){
 const ed=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"])
 return identity(random(32),ed.privateKey,new Uint8Array(await crypto.subtle.exportKey("raw",ed.publicKey)),random(32))
}
const size = 5242880
const hash = data => createHash('sha256').update(data).digest('hex')

function video() {
  const cwd = mkdtempSync(resolve(tmpdir(), 'wink-media-'))
  try {
    mkdirSync(resolve(cwd, 'evidence/media'), { recursive: true })
    const fixture = resolve(import.meta.dirname, 'macos/fixture/large.py')
    execFileSync('python3', ['-IB', fixture], { cwd })
    return readFileSync(resolve(cwd, 'evidence/media/large.mp4'))
  } finally { rmSync(cwd, { force: true, recursive: true }) }
}

for (const envelopeFirst of [false, true]) for (const interrupted of [false, true]) test((envelopeFirst ? 'envelope then complete' : 'complete then envelope') + ' bad_file, replacement interrupted ' + interrupted, async t => {
  const blob = new File([video()], 'large.mp4', { type: 'video/mp4' })
  assert.ok(blob.size > size && blob.size < 2 * size)
  const id = '20261216T101500Z-1280'
  const doc = { id, text: 'resumed', attachments: [{ name: blob.name, size: blob.size, contentType: blob.type }] }
  const files = [[blob.name, blob]]
  const journal = new Map()
  const store = {
    get: key => structuredClone(journal.get(key)),
    put: (key, value) => journal.set(key, structuredClone(value)),
    del: key => journal.delete(key),
    lock: (_, action) => action(),
  }
  const trace = { id, envelopeFirst, interrupted, grants: 0, posts: 0, parts: [], complete: [], answers: [] }
  const errors = []
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const reply = (value, status = 200) => { res.writeHead(status); res.end(JSON.stringify(value)) }
      if (req.url === '/envelopes') {
        trace.posts++
        assert.equal(req.method, 'POST')
        assert.ok(body.length > 0)
        return reply({ error: 'bad_file' }, 400)
      }
      if (req.url === '/files') trace.grants++
      const grant = String(trace.grants).padStart(32, '0')
      if (req.url === '/files' || req.url === '/files/' + grant + '/upload') {
        return reply({ id: grant, partSize: size, parts: [0, 1].map(n => origin + '/chunk/' + n) })
      }
      if (req.method === 'PUT') {
        const index = Number(req.url.split('/').pop())
        assert.equal(req.url, '/chunk/' + index)
        const cut = index === 1 && interrupted && trace.grants === 2 && trace.parts.length < (envelopeFirst ? 5 : 4)
        trace.parts.push({ index, digest: hash(body), status: cut ? 503 : 200 })
        if (!cut) res.setHeader('etag', trace.grants + '-' + index)
        return reply({}, cut ? 503 : 200)
      }
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/files/' + grant + '/complete')
      assert.deepEqual(JSON.parse(body).etags, [0, 1].map(n => trace.grants + '-' + n))
      if (trace.grants === (envelopeFirst ? 1 : 2)) {
        trace.complete.push(204)
        res.writeHead(204)
        return res.end()
      }
      trace.complete.push(400)
      reply({ error: 'bad_file' }, 400)
    } catch (error) { errors.push(error.message); res.writeHead(500); res.end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  const origin = 'http://127.0.0.1:' + server.address().port
  const device = await actor(), host = await actor()
  const pin = { channel: random(16), hostSigning: host.publicKey, hostReceiving: host.receivingPublicKey }
  const ctx = {
    store, origin, device, pin, maxFileBytes: 40000000,
    measureMedia: async file => ({ mediaType: 'video', seconds: movieSeconds(new Uint8Array(await file.arrayBuffer())) }),
    async request(path, method = 'GET', body) {
      const res = await fetch(origin + path, { method, body: JSON.stringify(body), redirect: 'error' })
      const data = res.status === 204 ? {} : await res.json()
      if (!res.ok) throw { status: res.status, code: data.error, data }
      return data
    },
  }
  for (let i = 0; i < 4; i++) {
    const answer = await outbox(ctx).send(doc, files)
    trace.answers.push(answer?.accepted ? { accepted: answer.accepted.id } : answer)
    if (i === Number(envelopeFirst) && interrupted) assert.deepEqual(store.get('send:' + id).parts[0].etags, ['2-0'])
  }
  console.log('WEB_TRACE ' + JSON.stringify(trace))
  assert.deepEqual(errors, [])
  assert.equal(trace.posts, 1)
  assert.equal(trace.grants, 2, 'renewal budget reset across phases')
  if (!envelopeFirst) {
    for (const index of [0, 1]) assert.equal(new Set(trace.parts.filter(p => p.index === index).map(p => p.digest)).size, 1)
  }
  assert.deepEqual(trace.parts.map(p => p.status), [200, 200, 200, ...(interrupted ? Array(envelopeFirst ? 2 : 1).fill(503) : []), 200])
  assert.deepEqual(trace.complete, envelopeFirst ? [204, 400] : [400, 204])
  const delays = Number(interrupted) + Number(envelopeFirst)
  assert.deepEqual(trace.answers, [...Array(delays).fill('unreachable'), ...Array(4 - delays).fill({ refused: 'badFile', code: 'bad_file' })])
})
