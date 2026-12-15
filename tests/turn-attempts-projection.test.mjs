import test from 'node:test'
import assert from 'node:assert/strict'
import {
  turnTokenAttemptsProjectionDefinition as def,
  turnTokenAttemptsStateSchema,
  turnTokenAttemptsViewSchema,
} from '../patches/token-meter/turn-attempts-projection.js'

const usage = (over = {}) => ({
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 7,
  cacheWriteTokens: 3,
  totalTokens: 130,
  ...over,
})
const stream = (u) => [{ type: 'chunk', time: 1, chunk: { type: 'usage', usage: u } }]
const ev = (type, data) => ({ type, data, time: 1, seq: 1 })
const header = (provider, model) => ev('request/header', { header: { config: { provider, model } }, reason: 'initial' })
const message = (turn, step, u, source = { provider: 'p', model: 'm' }) => ev('assistant/message', {
  turn, step, usage: u, stream: [], message: { source },
})

function fold(events) {
  let state = def.init()
  for (const event of events) {
    state = def.apply(state, event)
    turnTokenAttemptsStateSchema.parse(state)
  }
  const view = def.wire.view(state)
  turnTokenAttemptsViewSchema.parse(view)
  return { state, view }
}

function successTurn(turn = 1, step = 1, u = usage(), source) {
  return [
    ev('turn/start', { turn }),
    ev('step/start', { turn, step }),
    message(turn, step, u, source),
    ev('step/end', { turn, step }),
    ev('turn/end', { turn, reason: { kind: 'completed' } }),
  ]
}

test('single successful attempt carries route and exact buckets', () => {
  const { view } = fold([header('p', 'm'), ...successTurn()])
  const entry = view.byTurn['1']
  assert.equal(entry.complete, true)
  assert.equal(entry.attempts.length, 1)
  assert.deepEqual(entry.attempts[0], {
    turn: 1,
    step: 1,
    route: { provider: 'p', model: 'm' },
    usage: {
      uncachedInputTokens: 100,
      cacheReadTokens: 7,
      cacheWriteTokens: 3,
      outputTokens: 20,
      totalTokens: 130,
    },
  })
})

test('retry with no assistant/message is attributed from the session header', () => {
  const { view } = fold([
    header('p', 'm'),
    ev('turn/start', { turn: 1 }),
    ev('step/start', { turn: 1, step: 1 }),
    ev('assistant/attempt', { turn: 1, step: 1, stream: stream(usage({ inputTokens: 100 })) }),
    ev('llm/retry', { turn: 1, step: 1, retry: 1, retryId: 'r1', provider: 'p', mode: 'normal', policyKey: 'k', maxRetries: 2, delayMs: 1, failure: {} }),
    ev('llm/retry-started', { turn: 1, step: 1, retry: 1, retryId: 'r1' }),
    message(1, 1, usage({ inputTokens: 101, outputTokens: 21, totalTokens: 132 }), { provider: 'p', model: 'm' }),
    ev('step/end', { turn: 1, step: 1 }),
    ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ])
  const entry = view.byTurn['1']
  assert.equal(entry.complete, true)
  assert.equal(entry.attempts.length, 2)
  assert.deepEqual(entry.attempts.map((a) => a.route), [{ provider: 'p', model: 'm' }, { provider: 'p', model: 'm' }])
  assert.equal(entry.attempts[0].usage.uncachedInputTokens, 100)
  assert.equal(entry.attempts[1].usage.uncachedInputTokens, 101)
})

test('header from an earlier turn attributes a later failed attempt when no new header is logged', () => {
  const { view } = fold([
    header('p', 'm'),
    ...successTurn(1),
    ev('turn/start', { turn: 2 }),
    ev('step/start', { turn: 2, step: 1 }),
    ev('assistant/attempt', { turn: 2, step: 1, stream: stream(usage({ inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 })) }),
    ev('step/end', { turn: 2, step: 1 }),
    ev('turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  assert.equal(view.byTurn['1'].complete, true)
  assert.equal(view.byTurn['2'].complete, true)
  assert.deepEqual(view.byTurn['2'].attempts[0].route, { provider: 'p', model: 'm' })
  assert.equal(view.byTurn['2'].attempts[0].usage.uncachedInputTokens, 5)
})

test('a route change logged inside a later turn is used for its attempts only', () => {
  const { view } = fold([
    header('p', 'm'),
    ...successTurn(1),
    ev('turn/start', { turn: 2 }),
    ev('step/start', { turn: 2, step: 1 }),
    header('q', 'n'),
    message(2, 1, usage(), { provider: 'q', model: 'n' }),
    ev('step/end', { turn: 2, step: 1 }),
    ev('turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ])
  assert.deepEqual(view.byTurn['1'].attempts[0].route, { provider: 'p', model: 'm' })
  assert.deepEqual(view.byTurn['2'].attempts[0].route, { provider: 'q', model: 'n' })
})

test('message source fallback works without any header, and a conflicting source yields no route', () => {
  const fallback = fold([
    ...successTurn(1, 1, usage(), { provider: 'fallback', model: 'model' }),
  ])
  assert.deepEqual(fallback.view.byTurn['1'].attempts[0].route, { provider: 'fallback', model: 'model' })

  const conflict = fold([header('p', 'm'), ...successTurn(1, 1, usage(), { provider: 'q', model: 'n' })])
  assert.equal(conflict.view.byTurn['1'].attempts[0].route, undefined)

  const noRoute = fold([
    ev('turn/start', { turn: 1 }), ev('step/start', { turn: 1, step: 1 }),
    ev('assistant/attempt', { turn: 1, step: 1, stream: stream(usage()) }),
    ev('step/end', { turn: 1, step: 1 }), ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ])
  assert.equal(noRoute.view.byTurn['1'].attempts[0].route, undefined)
  assert.equal(noRoute.view.byTurn['1'].complete, true)
})

test('invalid totals and missing usage make the whole turn incomplete; a later valid turn recovers', () => {
  const missingUsage = [
    ev('turn/start', { turn: 1 }), header('p', 'm'), ev('step/start', { turn: 1, step: 1 }),
    ev('assistant/attempt', { turn: 1, step: 1, stream: [] }),
    ev('step/end', { turn: 1, step: 1 }), ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const { view } = fold([...missingUsage, header('p', 'm'), ...successTurn(2)])
  assert.deepEqual(view.byTurn['1'], { complete: false, attempts: [] })
  assert.equal(view.byTurn['2'].complete, true)

  const badTotal = fold([header('p', 'm'), ...successTurn(1, 1, usage({ totalTokens: 129 }))])
  assert.deepEqual(badTotal.view.byTurn['1'], { complete: false, attempts: [] })
})

test('missing step/end invalidates the turn and does not poison later turns', () => {
  const { view } = fold([
    header('p', 'm'),
    ev('turn/start', { turn: 1 }), ev('step/start', { turn: 1, step: 1 }),
    message(1, 1, usage()), ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ...successTurn(2),
  ])
  assert.deepEqual(view.byTurn['1'], { complete: false, attempts: [] })
  assert.equal(view.byTurn['2'].complete, true)
})

test('view keeps its reference until byTurn changes', () => {
  let state = def.init()
  for (const event of [header('p', 'm'), ...successTurn(1)]) state = def.apply(state, event)
  const view1 = def.wire.view(state)
  state = def.apply(state, ev('turn/start', { turn: 2 }))
  state = def.apply(state, ev('step/start', { turn: 2, step: 1 }))
  assert.equal(def.wire.view(state), view1)
  for (const event of [message(2, 1, usage()), ev('step/end', { turn: 2, step: 1 }), ev('turn/end', { turn: 2, reason: { kind: 'completed' } })]) {
    state = def.apply(state, event)
  }
  const view2 = def.wire.view(state)
  assert.notEqual(view2, view1)
  assert.equal(view2.byTurn['2'].complete, true)
})

test('wire declares summary exclusion and a versioned state', () => {
  assert.equal(def.key, 'turnTokenAttempts')
  assert.equal(def.stateVersion, 1)
  assert.equal(def.wire.summary, false)
})
