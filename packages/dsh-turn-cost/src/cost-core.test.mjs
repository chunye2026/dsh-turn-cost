import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseScaledPrice, normalizePriceBook, computeTurnCost, formatCnyAmount, COST_DENOMINATOR, PRICE_UNIT,
} from './cost-core.mjs'

const route = (provider = 'deepseek-official', model = 'deepseek-flash') => ({ provider, model })
const entry = (over = {}) => ({
  provider: 'deepseek-official', model: 'deepseek-flash',
  uncachedInputPerMillionCny: '2', cacheReadPerMillionCny: '0.04', cacheWritePerMillionCny: '0', outputPerMillionCny: '8',
  asOf: '2026-12-15', source: 'test', note: 'sample-only test tariff', ...over,
})
const priceBook = (routes = [entry()]) => normalizePriceBook({ useBuiltinBook: false, routes })
const attempt = (over = {}) => ({
  turn: 1, step: 1, route: route(),
  usage: { uncachedInputTokens: 100, cacheReadTokens: 7, cacheWriteTokens: 3, outputTokens: 20, totalTokens: 130 },
  ...over,
})
const projection = (attempts = [attempt()]) => ({ byTurn: { 1: { complete: true, attempts } } })
const usage = (over = {}) => ({ uncachedInputTokens: 100, cacheReadTokens: 7, cacheWriteTokens: 3, outputTokens: 20, totalTokens: 130, ...over })
const cost = (over = {}) => computeTurnCost({ turn: 1, usage: usage(), projection: projection(), priceBook: priceBook(), ...over })
const money = (text) => {
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'))
}

test('parseScaledPrice is exact and rejects negative, exponential, and over-precision strings', () => {
  assert.equal(parseScaledPrice('2'), 2n * PRICE_UNIT)
  assert.equal(parseScaledPrice('0.04'), 40_000_000_000n)
  assert.equal(parseScaledPrice('0'), 0n)
  assert.equal(parseScaledPrice('0.000000000001'), 1n)
  for (const bad of ['-1', '1e3', '.5', '00.5', '0.1234567890123', '', '2.', null, 2]) assert.equal(parseScaledPrice(bad), undefined, String(bad))
})

test('cost matches the screenshot example with hypothetical/illustrative rates', () => {
  const u = 18197
  const o = 207
  const a = attempt({
    usage: { uncachedInputTokens: u, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: o, reasoningTokens: 100, totalTokens: u + o },
  })
  const result = computeTurnCost({
    turn: 1,
    usage: { uncachedInputTokens: u, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: o, totalTokens: u + o },
    projection: projection([a]),
    priceBook: priceBook(),
  })
  assert.equal(result.status, 'priced')
  assert.equal(result.numerator, money('0.03805'))
  assert.deepEqual(formatCnyAmount(result.numerator), { kind: 'normal', text: '¥0.0381' })
  assert.deepEqual(result.asOf, ['2026-12-15'])
  assert.deepEqual(result.notes, ['sample-only test tariff'])
})

test('all four buckets are used; reasoningTokens is never added again', () => {
  const withReasoning = cost({ projection: projection([attempt({ usage: { ...attempt().usage, reasoningTokens: 20 } })]) })
  const withoutReasoning = cost()
  assert.equal(withReasoning.status, 'priced')
  assert.equal(withReasoning.numerator, withoutReasoning.numerator)
  const expected = 100n * 2n * PRICE_UNIT + 7n * parseScaledPrice('0.04') + 3n * 0n + 20n * 8n * PRICE_UNIT
  assert.equal(withoutReasoning.numerator, expected)
})

test('attempts are priced separately by their own route and summed exactly', () => {
  const book = priceBook([
    entry({ uncachedInputPerMillionCny: '1', cacheReadPerMillionCny: '0', cacheWritePerMillionCny: '0', outputPerMillionCny: '4' }),
    entry({ provider: 'other', model: 'm2', uncachedInputPerMillionCny: '2', cacheReadPerMillionCny: '0', cacheWritePerMillionCny: '0', outputPerMillionCny: '4' }),
  ])
  const a1 = attempt({ usage: { uncachedInputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 1_000_000 } })
  const a2 = attempt({ step: 2, route: route('other', 'm2'), usage: { uncachedInputTokens: 500_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100_000, totalTokens: 600_000 } })
  const result = computeTurnCost({
    turn: 1,
    usage: { uncachedInputTokens: 1_500_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100_000, totalTokens: 1_600_000 },
    projection: projection([a1, a2]), priceBook: book,
  })
  assert.equal(result.status, 'priced')
  assert.equal(result.numerator, money('2.4'))
  assert.deepEqual(formatCnyAmount(result.numerator), { kind: 'normal', text: '¥2.40' })
})

test('missing route price yields no partial total; missing projection/buckets are insufficient', () => {
  const missingPrice = cost({ projection: projection([attempt({ route: route('unknown', 'model') })]) })
  assert.deepEqual(missingPrice, { status: 'unpriced', missingRoutes: ['unknown/model'] })

  const noProjection = cost({ projection: undefined })
  assert.equal(noProjection.status, 'insufficient')
  assert.equal(noProjection.reason, 'projection-missing')

  const incomplete = computeTurnCost({ turn: 1, usage: usage(), projection: { byTurn: { 1: { complete: false, attempts: [attempt()] } } }, priceBook: priceBook() })
  assert.equal(incomplete.status, 'insufficient')

  const bad = attempt({ usage: { uncachedInputTokens: 100, cacheReadTokens: 7, outputTokens: 20, totalTokens: 127 } })
  const missingWriteBucket = computeTurnCost({
    turn: 1, usage: { uncachedInputTokens: 100, cacheReadTokens: 7, outputTokens: 20, totalTokens: 127 },
    projection: projection([bad]), priceBook: priceBook(),
  })
  assert.equal(missingWriteBucket.status, 'insufficient')
  assert.equal(missingWriteBucket.reason, 'attempt-usage')
})

test('aggregate and attempts must agree, including optional cache buckets and total', () => {
  const mismatch = cost({ usage: usage({ outputTokens: 21, totalTokens: 131 }) })
  assert.equal(mismatch.status, 'insufficient')
  assert.equal(mismatch.reason, 'mismatch')
  const mismatchRead = cost({ usage: usage({ cacheReadTokens: 8 }) })
  assert.equal(mismatchRead.reason, 'mismatch-cache-read')
  const mismatchWrite = cost({ usage: usage({ cacheWriteTokens: 4 }) })
  assert.equal(mismatchWrite.reason, 'mismatch-cache-write')
  const missingRoute = cost({ projection: projection([attempt({ route: undefined })]) })
  assert.equal(missingRoute.status, 'insufficient')
  const badTotal = cost({ projection: projection([attempt({ usage: { ...attempt().usage, totalTokens: 129 } })]) })
  assert.equal(badTotal.status, 'insufficient')
})

test('no config or invalid override is unpriced; explicit zero rate remains priced', () => {
  const noBook = cost({ priceBook: normalizePriceBook(undefined) })
  assert.equal(noBook.status, 'unpriced')
  const invalid = normalizePriceBook({ useBuiltinBook: false, routes: [entry({ uncachedInputPerMillionCny: 'oops' })] })
  assert.deepEqual(cost({ priceBook: invalid }), { status: 'unpriced', missingRoutes: ['deepseek-official/deepseek-flash'] })
  const free = cost({ priceBook: priceBook([entry({ uncachedInputPerMillionCny: '0', cacheReadPerMillionCny: '0', cacheWritePerMillionCny: '0', outputPerMillionCny: '0' })]) })
  assert.equal(free.status, 'priced')
  assert.equal(free.numerator, 0n)
  assert.deepEqual(formatCnyAmount(0n), { kind: 'zero', text: '¥0.0000' })
})

test('built-ins are used by default and user entries replace matching built-in routes as a whole', () => {
  const config = {
    useBuiltinBook: true,
    builtinRoutes: [entry({ uncachedInputPerMillionCny: '1' }), entry({ provider: 'p2', model: 'm2' })],
    routes: [entry({ uncachedInputPerMillionCny: '3' })],
  }
  const book = normalizePriceBook(config)
  assert.equal(book.routes.get('deepseek-official/deepseek-flash').uncached, 3n * PRICE_UNIT)
  assert.equal(book.routes.get('p2/m2').uncached, 2n * PRICE_UNIT)
  const disabled = normalizePriceBook({ ...config, useBuiltinBook: false })
  assert.equal(disabled.routes.get('p2/m2'), undefined)
  assert.equal(disabled.routes.get('deepseek-official/deepseek-flash').uncached, 3n * PRICE_UNIT)
})

test('rounding boundary is decided by the four-decimal half-up candidate', () => {
  assert.deepEqual(formatCnyAmount(money('0.99994')), { kind: 'normal', text: '¥0.9999' })
  assert.deepEqual(formatCnyAmount(money('0.99995')), { kind: 'normal', text: '¥1.00' })
  assert.deepEqual(formatCnyAmount(money('0.99996')), { kind: 'normal', text: '¥1.00' })
  assert.deepEqual(formatCnyAmount(money('1.004')), { kind: 'normal', text: '¥1.00' })
  assert.deepEqual(formatCnyAmount(money('12.345')), { kind: 'normal', text: '¥12.35' })
  assert.deepEqual(formatCnyAmount(money('1234567.89')), { kind: 'normal', text: '¥1,234,567.89' })
})

test('tiny positive amounts are not displayed as zero', () => {
  assert.deepEqual(formatCnyAmount(money('0.000049')), { kind: 'tiny', text: '< ¥0.0001' })
  assert.deepEqual(formatCnyAmount(money('0.00005')), { kind: 'normal', text: '¥0.0001' })
  assert.deepEqual(formatCnyAmount(money('0.0001')), { kind: 'normal', text: '¥0.0001' })
  assert.deepEqual(formatCnyAmount(0n), { kind: 'zero', text: '¥0.0000' })
})

test('the priced numerator is a non-negative bigint in CNY × 10^18 units', () => {
  const r = cost()
  assert.equal(typeof r.numerator, 'bigint')
  assert.ok(r.numerator >= 0n)
  assert.equal(r.numerator, 360_280_000_000_000n)
})
