import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, cpSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'

const fixture = join(import.meta.dirname, 'fixture')
const sdk = resolve(import.meta.dirname, '../../../..')
const target = 'probe'
const root = mkdtempSync(join(tmpdir(), 'wink-complete-'))
const home = join(root, 'wink-local')
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: join(home, 'tmp') }
function run(command, args, extra = {}) {
  execFileSync(command, args, { cwd: root, env: { ...env, ...extra }, stdio: 'inherit' })
}

test('resumed video survives bad_file before envelope admission', async t => {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(env.TMPDIR, { recursive: true })
  run('bash', [join(fixture, 'build.sh'), sdk, fixture])
  const { concurrentDeadlines } = await import('./concurrentDeadlines.mjs')
  await concurrentDeadlines(t, { root, fixture, target, run })
  for (const label of ['single', 'double', 'pause', 'pauseDouble']) {
    const flip = label === 'pauseDouble'
    const double = flip || label === 'double'
    const pause = flip || label === 'pause'
    await t.test(flip ? 'reactivation restores manual recovery across four offset changes' : pause ? 'reactivation restores the original deadline' : double ? 'second refusal allows exactly one manual copy' : 'one automatic renewal reaches done', t => {
      const out = join(root, 'evidence', 'test', target, label)
      mkdirSync(out, { recursive: true })
      if (process.env.WINK_TRACE_DIR) {
        t.after(() => cpSync(out, join(process.env.WINK_TRACE_DIR, label), { recursive: true }))
      }
      run('python3', ['-IB', join(fixture, 'collect.py'), target, out, 'mediaBadComplete'],
          { FLIP: flip ? '1' : '0', PAUSE: pause ? '1' : '0', DOUBLE: double ? '1' : '0', FULL_ROUND: '1' })
      const { events, traces, task } = JSON.parse(readFileSync(join(out, 'mediaBadComplete.json')))
      const log = traces[1].log
      assert.ok(log.includes('initialRoundFinished'))
      if (flip) assert.deepEqual(log.filter(line => line.startsWith('corrected ')), ['corrected 90.0', 'corrected -90.0', 'corrected 90.0', 'corrected -90.0'])
      if (pause) assert.equal(log.filter(line => line === 'reactivated armed true').length, 4)
      const complete = events.filter(e => e.route === 'complete')
      assert.deepEqual(complete.map(e => e.status), [400, double ? 400 : 204])
      for (const e of complete.filter(e => e.status === 400)) {
        assert.equal(e.error, 'bad_file')
        assert.equal(e.expected - e.stored, 8193)
      }
      const posts = events.filter(e => e.method === 'POST' && e.route === 'envelopes')
      assert.deepEqual(posts.map(e => e.status), double ? [] : [201])
      const chunks = events.filter(e => e.route === 'chunk')
      assert.equal(chunks[1].hash, chunks[2].hash)
      assert.equal(new Set(chunks.map(e => e.hash)).size, 4)
      if (double) {
        assert.ok(log.includes('idleAfterFailure'))
        const manual = log.filter(line => line.startsWith('manualVerified '))
        assert.equal(manual.length, 1)
        assert.notEqual(manual[0].split(' ')[1], task)
      } else {
        assert.ok(log.includes('queueAccepted ' + task))
        assert.deepEqual(events.filter(e => e.route === 'acks').map(e => e.diskCursor), [3, 4])
      }
    })
  }
})
