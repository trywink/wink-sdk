import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

// Each queue owns module-level state, globals and a real periodic timer.
for (const CUT of ['0', '1']) {
  test('autonomous upload recovery CUT=' + CUT, () => {
    const env = { ...process.env, CUT }
    delete env.NODE_TEST_CONTEXT
    const child = spawnSync(process.execPath, [
      '--test', '--test-reporter=spec', join(import.meta.dirname, 'webCycleCase.mjs'),
    ], { env, encoding: 'utf8', timeout: 90000 })
    assert.ifError(child.error)
    const log = child.stdout + child.stderr
    const traces = log.split('\n').filter(line => line.startsWith('CYCLE '))
    assert.equal(traces.length, 1, log)
    console.log(traces[0])
    assert.equal(JSON.parse(traces[0].slice(6)).interrupted, CUT === '1')
    assert.equal(child.status, 0, log)
    assert.match(log, /pass 1\b/)
  })
}
