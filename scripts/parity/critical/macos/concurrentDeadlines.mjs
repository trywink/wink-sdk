import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, cpSync } from 'node:fs'
import { join } from 'node:path'

export async function concurrentDeadlines(t, { root, fixture, target, run }) {
  for (const reverse of [false, true]) {
    const label = reverse ? 'reverse' : 'concurrent'
    await t.test(`two independent holds both wake, slow task ${reverse ? 1 : 2}`, t => {
      const out = join(root, 'evidence', 'test', target, label)
      mkdirSync(out, { recursive: true })
      if (process.env.WINK_TRACE_DIR) {
        t.after(() => cpSync(out, join(process.env.WINK_TRACE_DIR, label), { recursive: true }))
      }
      run('python3', ['-IB', join(fixture, 'collect.py'), target, out, 'concurrent'], { LONG_FIRST: reverse ? '1' : '0' })
      const { events, traces } = JSON.parse(readFileSync(join(out, 'raw.json')))
      assert.equal(events.filter(e => e.route === 'socket' && e.status === 101).length, 1)
      const posts = events.filter(e => e.route === 'envelopes' && e.method === 'POST')
      assert.deepEqual(posts.map(e => e.attempt), [1, 1, 2, 2])
      const due = traces[0].log.filter(s => s.startsWith('due ')).map(s => s.split(' '))
      assert.equal(new Set(due.map(row => row[1])).size, 2)
      assert.equal(due.length, 2)
      assert.ok((reverse ? -1 : 1) * (Number(due[1][2]) - Number(due[0][2])) > 1)
      for (const [, id, date] of due) {
        const pair = posts.filter(e => e.task === id)
        assert.deepEqual(pair.map(e => e.expires), [false, true])
        assert.deepEqual(pair.map(e => e.status), [201, 201])
        assert.equal(pair[0].hash, pair[1].hash)
        assert.ok(pair[1].at >= Number(date) && pair[1].at < Number(date) + 3)
      }
    })
  }
}

// Standalone invocation uses the same native build and lifecycle as the combined suite.
if (process.argv[1] === import.meta.filename) await import('./mediaBadComplete.mjs')
