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

import { registerHooks } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
const interrupted = process.env.CUT === '1'
test('one send, periodic refresh, double refusal and manual resend', async t => {
  let manual = false
  const start = Date.now()
  const blob = new File([video()], 'large.mp4', { type: 'video/mp4' })
  assert.ok(blob.size > size && blob.size < 2 * size)
  let id
  const text = 'fresh video'
  const files = [[blob.name, blob]]
  const journal = new Map()
  const store = {
    get: key => structuredClone(journal.get(key)),
    put: (key, value) => journal.set(key, structuredClone(value)),
    del: key => journal.delete(key),
    lock: (_, action) => action(),
  }
  const trace = { bytes:blob.size, interrupted, grants: 0, posts: 0, parts: [], complete: [], answers: [] }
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
        return reply({ expires: 1893456000, counted: true }, 201)
      }
      if (req.url === '/files') trace.grants++
      const grant = String(trace.grants).padStart(32, '0')
      if (req.url === '/files' || req.url === '/files/' + grant + '/upload') {
        return reply({ id: grant, partSize: size, parts: [0, 1].map(n => origin + '/chunk/' + n) })
      }
      if (req.method === 'PUT') {
        const index = Number(req.url.split('/').pop())
        assert.equal(req.url, '/chunk/' + index)
        const cut = index === 1 && interrupted && trace.grants === 2 && trace.parts.length === 3
        trace.parts.push({ index, digest: hash(body), status: cut ? 503 : 200 })
        if (!cut) res.setHeader('etag', trace.grants + '-' + index)
        return reply({}, cut ? 503 : 200)
      }
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/files/' + grant + '/complete')
      assert.deepEqual(JSON.parse(body).etags, [0, 1].map(n => trace.grants + '-' + n))
      if (manual) {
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
  const local = new Map()
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,String(v)),removeItem:k=>local.delete(k)},configurable:true})
  Object.assign(globalThis,{document:{scripts:[],hidden:false},window:globalThis,location:new URL(origin)})
  const src = name=>pathToFileURL(resolve(root,'src/'+name+'.js')).href
  const hooks=registerHooks({load(url,options,next){
    const m=next(url,options)
    if(url===src('render')) return {...m,source:String(m.source).replace('function render() {','function render() { return;')}
    if(url===src('overlay')) return {...m,source:String(m.source)+'\nexport { refreshRegularly };'}
    return m
  }})
  t.after(()=>hooks.deregister())
  const {refreshRegularly}=await import(src('overlay'))
  const {setUpLimits}=await import(src('limits'))
  setUpLimits()
  const {send}=await import(src('send'))
  const {resend}=await import(src('identity'))
  const {configure}=await import(src('config'))
  const {setUpTasks}=await import(src('tasks'))
  setUpTasks()
  const {sentList}=await import(src('list'))
  const {store:queue}=await import(src('store'))
  const db=new Map()
  Object.assign(queue,{...store,get:k=>structuredClone(db.get(k)),put:(k,v)=>db.set(k,structuredClone(v)),del:k=>db.delete(k),keys:()=>[...db.keys()]})
  queue.commit=queue.put
  queue.remove=queue.del
  queue.reserve=(k,v)=>{assert.ok(!db.has(k));queue.put(k,v)}
  const out=outbox(ctx)
  trace.refresh=[]
  const transport={connect(){},refresh(){trace.refresh.push(Date.now()-start);return true},
    async send(m,f,previous){
      const answer=await out.send(m,f,previous)
      trace.answers.push({ms:Date.now()-start,id:m.id,previous,answer:answer?.accepted?'accepted':answer,hash:hash(new Uint8Array(await f[0][1].arrayBuffer()))})
      return answer
    }}
  configure({channel:()=> 'lab',sealed:()=>true,unbound:()=>false,presenceOf:()=>null,transport:()=>transport})
  const interval=globalThis.setInterval
  let timer
  globalThis.setInterval=(...args)=>timer=interval(...args)
  try { refreshRegularly() } finally {globalThis.setInterval=interval}
  t.after(()=>{clearInterval(timer);console.log('CYCLE '+JSON.stringify(trace))})
  await sleep(50)
  const row=await send({text,attachment:{files,kind:'video',context:{app:{name:'lab'},metadata:{}}}})
  assert.ok(row)
  id=row.id
  const current=()=>sentList().find(r=>r.id===id)
  const wait=async predicate=>{for(let n=0;n<280;n++){if(predicate())return;await sleep(50)}assert.fail('queue timeout')}
  await wait(()=>current()?.resend || trace.answers.length>=3)
  assert.equal(trace.grants,2,'autonomous overrun')
  assert.equal(current().resend,'badFile')
  assert.deepEqual(trace.complete,[400,400])
  assert.equal(trace.posts,0)
  assert.deepEqual(trace.parts.map(p=>p.status),[200,200,200,...(interrupted?[503]:[]),200])
  for(const index of [0,1]) assert.equal(new Set(trace.parts.filter(p=>p.index===index).map(p=>p.digest)).size,1)
  if(interrupted) assert.ok(trace.refresh.length>=2 && trace.answers[0].answer==='unreachable')
  await sleep(5300)
  assert.equal(trace.grants,2)
  assert.equal(trace.answers.length,interrupted?2:1)
  assert.deepEqual(trace.answers.at(-1).answer,{refused:'badFile',code:'bad_file'})
  assert.ok(trace.answers.every(a=>a.id===id))
  trace.beforeManual={grants:trace.grants,posts:trace.posts,ms:Date.now()-start}
  manual=true
  await Promise.all([resend(current()),resend(current())])
  await wait(()=>trace.answers.at(-1)?.answer==='accepted' && !sentList()[0]?.unsent)
  const last=trace.answers.at(-1)
  assert.notEqual(last.id,id)
  assert.equal(last.previous,id)
  assert.deepEqual(sentList()[0].previousIDs,[id])
  assert.equal(sentList().length,1)
  assert.equal(trace.grants,3)
  assert.deepEqual(trace.complete,[400,400,204])
  assert.equal(trace.posts,1)
  await sleep(5200)
  assert.equal(trace.posts,1)
  assert.equal(trace.grants,3)
  assert.equal(trace.answers.length,interrupted?3:2)
  assert.deepEqual(trace.parts.slice(-2).map(p=>[p.index,p.status]),[[0,200],[1,200]])
  for(const a of trace.answers)assert.equal(a.hash,hash(new Uint8Array(await blob.arrayBuffer())))
  assert.deepEqual(errors,[])
})
