import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, cpSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'


const sdk = resolve(import.meta.dirname, '../../../..')
const target = 'probe'
const root = mkdtempSync(join(tmpdir(), 'wink-complete-'))
const home = join(root, 'wink-local')
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: join(home, 'tmp') }
function run(command, args, extra = {}) {
  execFileSync(command, args, { cwd: root, env: { ...env, ...extra }, stdio: 'inherit' })
}

test('clock correction preserves local retry deadlines', async t => {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(env.TMPDIR, { recursive: true })
  const fixture = join(root, 'fixture')
  cpSync(join(import.meta.dirname, 'fixture'), fixture, { recursive: true })
  cpSync(join(import.meta.dirname, 'shift', 'Deadlines.swift'), join(fixture, 'Deadlines.swift'))
  run('bash', [join(fixture, 'build.sh'), sdk, fixture])
  {
    const label = 'reverse'
    await t.test(`offset correction between submissions, slow task first`, t => {
      const out = join(root, 'evidence', 'test', target, label)
      mkdirSync(out, { recursive: true })
      if (process.env.WINK_TRACE_DIR) {
        t.after(() => cpSync(out, join(process.env.WINK_TRACE_DIR, label), { recursive: true }))
      }
      run('python3', ['-IB', join(fixture, 'collect.py'), target, out, 'concurrent'])
      const { events, traces } = JSON.parse(readFileSync(join(out, 'raw.json')))
      assert.equal(events.filter(e => e.route === 'socket' && e.status === 101).length, 1)
      const posts = events.filter(e => e.route === 'envelopes' && e.method === 'POST')
      assert.deepEqual(posts.map(e => e.attempt), [1, 1, 2, 2])
      const lines = traces[0].log
      const original = lines.find(line => line.startsWith('originalWake ')).split(' ')
      assert.equal(Number(original[3]), -90)
      const due = traces[0].log.filter(s => s.startsWith('due ')).map(s => s.split(' '))
      assert.equal(new Set(due.map(row => row[1])).size, 2)
      assert.equal(due.length, 2)
      assert.ok(Number(due[0][2]) - Number(due[1][2]) > 1)
      assert.equal(Number(original[1]), Number(due[0][2]))
      assert.equal(Number(lines.find(line => line.startsWith('initialWake ')).split(' ')[1]), Number(due[1][2]))
      for (const [, id, date] of due) {
        const pair = posts.filter(e => e.task === id)
        assert.deepEqual(pair.map(e => e.expires), [false, true])
        assert.deepEqual(pair.map(e => e.status), [201, 201])
        assert.equal(pair[0].hash, pair[1].hash)
        assert.ok(pair[1].at >= Number(date) && pair[1].at < Number(date) + 3)
      }
    })
  }
})
