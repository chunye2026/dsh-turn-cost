import test from 'node:test'
import assert from 'node:assert/strict'
import { Config } from '../packages/dsh-turn-cost/index.js'

test('Host config exposes the default CNY book through volatile fields', () => {
  const config = Config({})
  assert.equal(config.useBuiltinBook.get(), true)
  const routes = config.builtinRoutes.get()
  assert.equal(routes.length, 2)
  assert.deepEqual(routes.map((route) => route.model), ['deepseek-flash', 'deepseek-v4-pro'])
  const flash = routes[0]
  assert.equal(flash.provider, 'deepseek-official')
  assert.equal(flash.uncachedInputPerMillionCny, '2')
  assert.equal(flash.cacheReadPerMillionCny, '0.04')
  assert.equal(flash.cacheWritePerMillionCny, '0')
  assert.equal(flash.outputPerMillionCny, '8')
  assert.equal(flash.asOf, '2026-12-15')
  assert.match(flash.source, /^https:\/\/api-docs\.deepseek\.com\//)
  assert.equal(config.routes.get().length, 0)
})

test('Host config rejects malformed rates and accepts a full override entry', () => {
  const base = {
    provider: 'deepseek-official', model: 'deepseek-flash',
    uncachedInputPerMillionCny: '1.5', cacheReadPerMillionCny: '0.03', cacheWritePerMillionCny: '0',
    outputPerMillionCny: '6', asOf: '2026-12-15', source: 'test', note: 'test',
  }
  const config = Config({ useBuiltinBook: true, routes: [base] })
  assert.equal(config.routes.get()[0].uncachedInputPerMillionCny, '1.5')
  assert.throws(() => Config({ routes: [{ ...base, uncachedInputPerMillionCny: 'oops' }] }), /match regexp/)
  assert.throws(() => Config({ routes: [{ ...base, outputPerMillionCny: '-1' }] }), /match regexp/)
  assert.throws(() => Config({ routes: [{ ...base, asOf: '2026/12/15' }] }), /match regexp/)
})
