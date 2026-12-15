/* Built from src/client.template.js + src/cost-core.mjs by src/build-client.mjs. */
window.__ModuleLoader__.load({
  id: '@local/dsh-turn-cost',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'turn-cost'

    const zh = {
      'cost.label': '预估费用（人民币）',
      'cost.unpriced': '暂无报价',
      'cost.insufficient': '用量信息不足',
      'cost.detail': '按 {asOf} 人民币价目估算，仅供参考，非账单。',
      'cost.detailWithNote': '按 {asOf} 人民币价目估算，仅供参考，非账单。{note}',
      'cost.detail.unpriced': '尚未配置该模型路由的人民币价目。',
      'cost.detail.unpricedRoutes': '尚未配置以下路由的人民币价目：{routes}。',
      'cost.detail.insufficient': '缺少可验证的逐次用量或路由，未估算费用。',
    }
    const en = {
      'cost.label': 'Estimated cost (CNY)',
      'cost.unpriced': 'No quote available',
      'cost.insufficient': 'Insufficient usage data',
      'cost.detail': 'Estimated from the {asOf} CNY price book. For reference only; not a bill.',
      'cost.detailWithNote': 'Estimated from the {asOf} CNY price book. For reference only; not a bill. {note}',
      'cost.detail.unpriced': 'No CNY rate is configured for this model route.',
      'cost.detail.unpricedRoutes': 'No CNY rate is configured for: {routes}.',
      'cost.detail.insufficient': 'Per-attempt usage or routing is incomplete, so no cost was estimated.',
    }

    /** Pure, dependency-free RMB cost calculation for the turn-usage dialog. */

const PRICE_SCALE = 12
const PRICE_UNIT = 10n ** 12n
const COST_DENOMINATOR = 1_000_000n * PRICE_UNIT

const PRICE_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,12})?$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Convert a non-negative decimal CNY-per-million-token string into integer
 * units of 1e-12 CNY per million tokens. No binary floating point participates.
 * @param {unknown} value
 * @returns {bigint | undefined}
 */
function parseScaledPrice(value) {
  if (typeof value !== 'string' || !PRICE_PATTERN.test(value)) return undefined
  const [whole, fraction = ''] = value.split('.')
  const digits = fraction.padEnd(PRICE_SCALE, '0')
  return BigInt(whole) * PRICE_UNIT + (digits === '' ? 0n : BigInt(digits))
}

/**
 * Merge the Host-provided price configuration into an exact, validated lookup.
 * Built-in entries are replaced by a user entry with the same provider/model;
 * an invalid override poisons that key rather than silently falling back.
 *
 * @param {unknown} config - effective Config.priceBook value from ConfigForms
 * @returns {{ routes: Map<string, {valid: boolean, uncached?: bigint, read?: bigint, write?: bigint, output?: bigint, asOf?: string, source?: string, note?: string}> }}
 */
function normalizePriceBook(config) {
  const routes = new Map()
  const addEntries = (entries) => {
    if (!Array.isArray(entries)) return
    for (const entry of entries) {
      if (!isRecord(entry)) continue
      const provider = typeof entry.provider === 'string' ? entry.provider : ''
      const model = typeof entry.model === 'string' ? entry.model : ''
      if (provider.length === 0 || model.length === 0) continue
      const key = `${provider}/${model}`
      const uncached = parseScaledPrice(entry.uncachedInputPerMillionCny)
      const read = parseScaledPrice(entry.cacheReadPerMillionCny)
      const write = parseScaledPrice(entry.cacheWritePerMillionCny)
      const output = parseScaledPrice(entry.outputPerMillionCny)
      const asOf = typeof entry.asOf === 'string' && DATE_PATTERN.test(entry.asOf) ? entry.asOf : ''
      if (uncached === undefined || read === undefined || write === undefined || output === undefined || asOf === '') {
        routes.set(key, { valid: false })
        continue
      }
      routes.set(key, {
        valid: true,
        uncached,
        read,
        write,
        output,
        asOf,
        source: typeof entry.source === 'string' ? entry.source : '',
        note: typeof entry.note === 'string' ? entry.note : '',
      })
    }
  }
  if (isRecord(config)) {
    if (config.useBuiltinBook !== false) addEntries(config.builtinRoutes)
    addEntries(config.routes)
  }
  return { routes }
}

function readUsageBuckets(usage) {
  if (!isRecord(usage)) return undefined
  const u = usage.uncachedInputTokens
  const r = usage.cacheReadTokens
  const w = usage.cacheWriteTokens
  const o = usage.outputTokens
  const t = usage.totalTokens
  if (![u, r, w, o, t].every(isCount)) return undefined
  if (u + r + w + o !== t) return undefined
  return { u, r, w, o, t }
}

/**
 * Quote one completed Turn from the Chat-provided aggregate plus the
 * per-attempt projection. Never returns a partial total.
 *
 * @param {{turn: number, usage: unknown, projection: unknown, priceBook: {routes: Map} | undefined}} input
 * @returns {{status: 'priced', numerator: bigint, asOf: string[], notes: string[]} |
 *           {status: 'unpriced', missingRoutes: string[]} |
 *           {status: 'insufficient', reason: string}}
 */
function computeTurnCost({ turn, usage, projection, priceBook }) {
  if (!isCount(turn)) return { status: 'insufficient', reason: 'turn' }
  if (!isRecord(usage)
    || !isCount(usage.uncachedInputTokens)
    || !isCount(usage.outputTokens)
    || !isCount(usage.totalTokens)) {
    return { status: 'insufficient', reason: 'usage' }
  }
  if (!isRecord(projection) || !isRecord(projection.byTurn)) {
    return { status: 'insufficient', reason: 'projection-missing' }
  }
  const entry = Object.hasOwn(projection.byTurn, String(turn)) ? projection.byTurn[String(turn)] : undefined
  if (!isRecord(entry) || entry.complete !== true || !Array.isArray(entry.attempts) || entry.attempts.length === 0) {
    return { status: 'insufficient', reason: 'projection-incomplete' }
  }
  if (!priceBook || !(priceBook.routes instanceof Map)) {
    return { status: 'unpriced', missingRoutes: [] }
  }

  const attempts = []
  let sumU = 0
  let sumR = 0
  let sumW = 0
  let sumO = 0
  let sumT = 0
  for (const attempt of entry.attempts) {
    if (!isRecord(attempt) || attempt.turn !== turn || !isRecord(attempt.route)) {
      return { status: 'insufficient', reason: 'attempt' }
    }
    const provider = attempt.route.provider
    const model = attempt.route.model
    if (typeof provider !== 'string' || provider.length === 0
      || typeof model !== 'string' || model.length === 0) {
      return { status: 'insufficient', reason: 'route' }
    }
    const buckets = readUsageBuckets(attempt.usage)
    if (buckets === undefined) return { status: 'insufficient', reason: 'attempt-usage' }
    sumU += buckets.u
    sumR += buckets.r
    sumW += buckets.w
    sumO += buckets.o
    sumT += buckets.t
    if (![sumU, sumR, sumW, sumO, sumT].every(Number.isSafeInteger)) {
      return { status: 'insufficient', reason: 'attempt-sum' }
    }
    const key = `${provider}/${model}`
    const rate = priceBook.routes.get(key)
    attempts.push({ buckets, rate, route: key })
  }

  // Cross-check the projection against the aggregate the dialog already shows.
  if (sumU !== usage.uncachedInputTokens || sumO !== usage.outputTokens || sumT !== usage.totalTokens) {
    return { status: 'insufficient', reason: 'mismatch' }
  }
  if (usage.cacheReadTokens !== undefined && sumR !== usage.cacheReadTokens) {
    return { status: 'insufficient', reason: 'mismatch-cache-read' }
  }
  if (usage.cacheWriteTokens !== undefined && sumW !== usage.cacheWriteTokens) {
    return { status: 'insufficient', reason: 'mismatch-cache-write' }
  }

  const missingRoutes = []
  for (const item of attempts) {
    if (!item.rate || item.rate.valid !== true) {
      if (!missingRoutes.includes(item.route)) missingRoutes.push(item.route)
    }
  }
  if (missingRoutes.length > 0) return { status: 'unpriced', missingRoutes }

  let numerator = 0n
  const asOf = []
  const notes = []
  for (const item of attempts) {
    const { buckets, rate } = item
    numerator += BigInt(buckets.u) * rate.uncached
      + BigInt(buckets.r) * rate.read
      + BigInt(buckets.w) * rate.write
      + BigInt(buckets.o) * rate.output
    if (!asOf.includes(rate.asOf)) asOf.push(rate.asOf)
    if (rate.note && !notes.includes(rate.note)) notes.push(rate.note)
  }
  asOf.sort()
  return { status: 'priced', numerator, asOf, notes }
}

function formatUnits(units, decimalPlaces) {
  const scale = 10n ** BigInt(decimalPlaces)
  const whole = units / scale
  let fraction = (units % scale).toString().padStart(decimalPlaces, '0')
  if (decimalPlaces === 0) fraction = ''
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return decimalPlaces === 0 ? grouped : `${grouped}.${fraction}`
}

/**
 * Format an exact CNY numerator. Precision is chosen from the four-decimal
 * half-up candidate: R4 < 1 => four decimals; R4 >= 1 => two decimals from the
 * original exact numerator. No binary floating point is involved.
 *
 * @param {bigint} numerator - CNY × 10^18
 * @returns {{kind: 'zero' | 'tiny' | 'normal', text: string}}
 */
function formatCnyAmount(numerator) {
  if (typeof numerator !== 'bigint' || numerator < 0n) throw new TypeError('numerator must be a non-negative bigint')
  if (numerator === 0n) return { kind: 'zero', text: '¥0.0000' }

  const roundTo = (decimalPlaces) => {
    const ten = 10n ** BigInt(decimalPlaces)
    return (numerator * ten * 2n + COST_DENOMINATOR) / (COST_DENOMINATOR * 2n)
  }
  const rounded4 = roundTo(4)
  if (rounded4 === 0n) return { kind: 'tiny', text: '< ¥0.0001' }
  if (rounded4 < 10_000n) return { kind: 'normal', text: `¥${formatUnits(rounded4, 4)}` }
  return { kind: 'normal', text: `¥${formatUnits(roundTo(2), 2)}` }
}

    const styles = {
      row: {
        display: 'grid',
        gridTemplateColumns: 'minmax(76px, auto) minmax(0, 1fr)',
        columnGap: '16px',
        marginTop: '6px',
        minWidth: 0,
        color: 'var(--dsw-alias-label-tertiary)',
      },
      label: { minWidth: 0 },
      value: {
        minWidth: 0,
        color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
        textAlign: 'right',
      },
      srOnly: {
        position: 'absolute',
        width: '1px',
        height: '1px',
        padding: 0,
        margin: '-1px',
        overflow: 'hidden',
        clip: 'rect(0, 0, 0, 0)',
        whiteSpace: 'nowrap',
        border: 0,
      },
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, {
        zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en,
      }), 'turn-cost: dictionaries')

      const form = ctx.configForms.get(NS)
      const subscribe = (listener) => form.subscribe(listener)
      const getConfigSnapshot = () => form.getSnapshot()

      function TurnCostRow({ turn, usage, useProjection, t }) {
        const snapshot = React.useSyncExternalStore(subscribe, getConfigSnapshot, getConfigSnapshot)
        const projection = useProjection('turnTokenAttempts')
        const priceBook = React.useMemo(
          () => normalizePriceBook(snapshot.value),
          [snapshot.value],
        )
        const result = computeTurnCost({ turn, usage, projection, priceBook })

        let value
        let detail
        if (result.status === 'priced') {
          value = `≈ ${formatCnyAmount(result.numerator).text}`
          const asOf = result.asOf.join(', ')
          const note = result.notes.join(' ')
          detail = note.length > 0
            ? t('cost.detailWithNote', { asOf, note })
            : t('cost.detail', { asOf })
        } else if (result.status === 'unpriced') {
          value = t('cost.unpriced')
          detail = result.missingRoutes.length > 0
            ? t('cost.detail.unpricedRoutes', { routes: result.missingRoutes.join(', ') })
            : t('cost.detail.unpriced')
        } else {
          value = t('cost.insufficient')
          detail = t('cost.detail.insufficient')
        }

        return h('div', {
          'data-turn-cost': true,
          'data-turn-cost-status': result.status,
          role: 'group',
          tabIndex: 0,
          title: detail,
          style: styles.row,
        },
        h('span', { style: styles.label }, t('cost.label')),
        h('span', { style: styles.value }, value),
        h('span', { style: styles.srOnly }, detail))
      }

      ctx.slots.inject('conversation.chat.turnUsage.details', () => ctx.slots.register({
        name: 'conversation.chat.turnUsage.details',
        id: 'turn-cost',
        order: 0,
        locale: NS,
      }, TurnCostRow))
    }

    return { inject: ['slots', 'locale', 'configForms'], apply }
  },
})
