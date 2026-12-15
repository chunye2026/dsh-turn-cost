/**
 * Host half of the turn-cost bundle.
 *
 * It owns only the effective price book and exposes it as volatile config so
 * the Web client can read it through the existing Settings/ConfigForms mirror.
 * No network access, model calls, tools, or Session writes happen here.
 */
import z from '@deepseek-ai/schemastery'
import { turnTokenAttemptsProjectionDefinition } from './turn-attempts-projection.js'

const RATE_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,12})?$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const OFFICIAL_SOURCE = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'
const OFFICIAL_NOTE = '按 2026-12-15 官方公开高峰时段单价估算；空闲时段约为其一半，未按时段区分；官方价目未单列缓存写入费，按 0 计。'

const rate = () => z.string().pattern(RATE_PATTERN).required()
const priceEntry = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  uncachedInputPerMillionCny: rate(),
  cacheReadPerMillionCny: rate(),
  cacheWritePerMillionCny: rate(),
  outputPerMillionCny: rate(),
  asOf: z.string().pattern(DATE_PATTERN).required(),
  source: z.string(),
  note: z.string(),
})

/**
 * Curated defaults copied from DeepSeek's public pricing page on 2026-12-15.
 * They are deliberately static: this V1 does not claim to model time-of-day
 * discounts. A user route with the same provider/model replaces the whole
 * built-in entry; keeping a rate table is a data maintenance task.
 */
const BUILTIN_ROUTES = [
  {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    uncachedInputPerMillionCny: '2',
    cacheReadPerMillionCny: '0.04',
    cacheWritePerMillionCny: '0',
    outputPerMillionCny: '8',
    asOf: '2026-12-15',
    source: OFFICIAL_SOURCE,
    note: OFFICIAL_NOTE,
  },
  {
    provider: 'deepseek-official',
    model: 'deepseek-v4-pro',
    uncachedInputPerMillionCny: '9',
    cacheReadPerMillionCny: '0.30',
    cacheWritePerMillionCny: '0',
    outputPerMillionCny: '27',
    asOf: '2026-12-15',
    source: OFFICIAL_SOURCE,
    note: OFFICIAL_NOTE,
  },
]

export const Config = z.object({
  useBuiltinBook: z.boolean().default(true).volatile(),
  builtinRoutes: z.array(priceEntry).default(BUILTIN_ROUTES).volatile(),
  routes: z.array(priceEntry).default([]).volatile(),
})

/**
 * Register the pure attempt projection in this profile too. The matching
 * token-meter core registration (when the core patch is present) shares the
 * same key/version unit; keeping this idempotent registration lets a linked
 * development bundle hot-reload onto an already-running Host during testing.
 */
export const inject = ['sessionProjections']

export async function apply(ctx) {
  await ctx.sessionProjections.register(turnTokenAttemptsProjectionDefinition)
}
