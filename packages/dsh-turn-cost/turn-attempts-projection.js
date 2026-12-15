/**
 * Per-attempt token accounting for the completed-Turn usage disclosure.
 *
 * This projection is derived only from durable Session events. It tracks the
 * latest request/header route across the whole Session (headers are reused and
 * may belong to an earlier Turn) and attributes every attempt — including a
 * failed or retried assistant/attempt with no message source — to that route.
 * It contains token and route facts only; pricing is a render-time concern.
 */
import { z } from "zod";
import { lastAssistantStreamChunk } from "@deepseek-ai/dsh-llm";

const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

const routeSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1)
}).strict();

const storedUsageSchema = z.object({
  inputTokens: countSchema,
  outputTokens: countSchema,
  cacheReadTokens: countSchema.optional(),
  cacheWriteTokens: countSchema.optional(),
  reasoningTokens: countSchema.optional(),
  totalTokens: countSchema.optional()
}).strict();

const attemptUsageSchema = z.object({
  uncachedInputTokens: countSchema,
  outputTokens: countSchema,
  cacheReadTokens: countSchema.optional(),
  cacheWriteTokens: countSchema.optional(),
  reasoningTokens: countSchema.optional(),
  totalTokens: countSchema
}).strict();

const attemptSchema = z.object({
  turn: countSchema,
  step: countSchema,
  route: routeSchema.optional(),
  usage: attemptUsageSchema
}).strict();

const turnEntrySchema = z.object({
  complete: z.boolean(),
  attempts: z.array(attemptSchema)
}).strict();

const byTurnSchema = z.record(z.string(), turnEntrySchema);

const activeSchema = z.object({
  turn: countSchema,
  phase: z.enum(["idle", "open", "closed", "settled"]),
  step: countSchema.nullable(),
  settledBy: z.enum(["message", "retry"]).nullable(),
  sample: storedUsageSchema.nullable(),
  invalid: z.boolean(),
  attempts: z.array(attemptSchema)
}).strict();

export const turnTokenAttemptsStateSchema = z.object({
  route: routeSchema.nullable(),
  active: activeSchema.nullable(),
  byTurn: byTurnSchema
}).strict();

export const turnTokenAttemptsViewSchema = z.object({
  byTurn: byTurnSchema
}).strict();

function isCount(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function safeSum(values) {
  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return total;
}

function routeFrom(value) {
  if (typeof value !== "object" || value === null) return null;
  const { provider, model } = value;
  return typeof provider === "string" && provider.length > 0
    && typeof model === "string" && model.length > 0
    ? { provider, model }
    : null;
}

function messageRoute(message) {
  return routeFrom(message?.source);
}

/** Keep only validated numeric usage fields in checkpointable state. */
function storedSample(value) {
  if (typeof value !== "object" || value === null) return null;
  const sample = {};
  for (const key of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens", "totalTokens"]) {
    const field = value[key];
    if (field === undefined) continue;
    if (!isCount(field)) return null;
    sample[key] = field;
  }
  return isCount(sample.inputTokens) && isCount(sample.outputTokens) ? sample : null;
}

function streamUsage(stream) {
  if (!Array.isArray(stream)) return undefined;
  return lastAssistantStreamChunk(stream, "usage")?.usage;
}

/** Same precision, bucket, and exact-total rules as turn-usage.ts. */
function normalizeUsage(usage) {
  if (typeof usage !== "object" || usage === null) return undefined;
  const {
    inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, totalTokens
  } = usage;
  if (!isCount(inputTokens) || !isCount(outputTokens)) return undefined;
  if (cacheReadTokens !== undefined && !isCount(cacheReadTokens)) return undefined;
  if (cacheWriteTokens !== undefined && !isCount(cacheWriteTokens)) return undefined;
  if (reasoningTokens !== undefined && (!isCount(reasoningTokens) || reasoningTokens > outputTokens)) return undefined;

  const knownPrompt = safeSum([
    inputTokens,
    ...(cacheReadTokens === undefined ? [] : [cacheReadTokens]),
    ...(cacheWriteTokens === undefined ? [] : [cacheWriteTokens])
  ]);
  if (knownPrompt === undefined) return undefined;

  let exactTotal;
  if (totalTokens !== undefined) {
    if (!isCount(totalTokens)) return undefined;
    const exactPrompt = totalTokens - outputTokens;
    if (!isCount(exactPrompt) || exactPrompt < knownPrompt) return undefined;
    if (cacheReadTokens !== undefined && cacheWriteTokens !== undefined && exactPrompt !== knownPrompt) return undefined;
    exactTotal = totalTokens;
  } else {
    if (cacheReadTokens === undefined || cacheWriteTokens === undefined) return undefined;
    const derivedTotal = safeSum([knownPrompt, outputTokens]);
    if (derivedTotal === undefined) return undefined;
    exactTotal = derivedTotal;
  }

  return {
    uncachedInputTokens: inputTokens,
    outputTokens,
    totalTokens: exactTotal,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens })
  };
}

function newActive(turn) {
  return {
    turn,
    phase: "idle",
    step: null,
    settledBy: null,
    sample: null,
    invalid: false,
    attempts: []
  };
}

function invalidState(state) {
  if (state.active === null || state.active.invalid) return state;
  return { ...state, active: { ...state.active, invalid: true } };
}

/**
 * Close one attempt with the supplied (already stored) sample and route.
 * Returns undefined when the usage sample cannot be validated; the caller marks
 * the whole Turn invalid in that case.
 */
function completeAttempt(state, active, sample, route) {
  if (sample === null) return undefined;
  const usage = normalizeUsage(sample);
  if (usage === undefined) return undefined;
  const attempt = {
    turn: active.turn,
    step: active.step,
    ...(route === null ? {} : { route: { provider: route.provider, model: route.model } }),
    usage
  };
  return {
    ...state,
    active: {
      ...active,
      phase: "closed",
      settledBy: null,
      sample: null,
      attempts: [...active.attempts, attempt]
    }
  };
}

/** For a successful message, prefer the request header; surface conflicts as unknown. */
function messageAttemptRoute(headerRoute, message) {
  const fromMessage = messageRoute(message);
  if (headerRoute !== null && fromMessage !== null) {
    return headerRoute.provider === fromMessage.provider && headerRoute.model === fromMessage.model
      ? headerRoute
      : null;
  }
  return headerRoute ?? fromMessage;
}

const viewCache = new WeakMap();

function viewOf(state) {
  let view = viewCache.get(state.byTurn);
  if (view === undefined) {
    view = { byTurn: state.byTurn };
    viewCache.set(state.byTurn, view);
  }
  return view;
}

export const turnTokenAttemptsProjectionDefinition = {
  key: "turnTokenAttempts",
  stateVersion: 1,
  stateSchema: turnTokenAttemptsStateSchema,
  init: () => ({ route: null, active: null, byTurn: {} }),
  apply(state, event) {
    if (event.type === "request/header") {
      const nextRoute = routeFrom(event.data?.header?.config);
      const current = state.route;
      if (nextRoute === null && current === null) return state;
      if (nextRoute !== null && current !== null
        && nextRoute.provider === current.provider && nextRoute.model === current.model) return state;
      return { ...state, route: nextRoute };
    }

    const active = state.active;

    if (event.type === "turn/start") {
      const turn = event.data?.turn;
      if (!isCount(turn)) return state;
      if (active !== null) {
        // A second start before any end is malformed; close the old Turn as
        // incomplete and begin the new one so later valid Turns remain usable.
        return {
          ...state,
          byTurn: { ...state.byTurn, [String(active.turn)]: { complete: false, attempts: [] } },
          active: newActive(turn)
        };
      }
      return { ...state, active: newActive(turn) };
    }

    if (active === null) return state;

    if (event.type === "turn/end") {
      const valid = isCount(event.data?.turn)
        && event.data.turn === active.turn
        && !active.invalid
        && active.phase === "idle"
        && active.attempts.length > 0;
      return {
        ...state,
        active: null,
        byTurn: {
          ...state.byTurn,
          [String(active.turn)]: valid
            ? { complete: true, attempts: active.attempts }
            : { complete: false, attempts: [] }
        }
      };
    }

    if (active.invalid) return state;

    switch (event.type) {
      case "step/start": {
        if (event.data?.turn !== active.turn || active.phase !== "idle" || !isCount(event.data?.step)) {
          return invalidState(state);
        }
        return { ...state, active: { ...active, phase: "open", step: event.data.step, sample: null, settledBy: null } };
      }
      case "assistant/attempt": {
        if (event.data?.turn !== active.turn || event.data?.step !== active.step || active.phase !== "open") {
          return invalidState(state);
        }
        const raw = streamUsage(event.data.stream) ?? active.sample;
        const closed = completeAttempt(state, active, storedSample(raw), state.route);
        return closed ?? invalidState(state);
      }
      case "assistant/message": {
        if (event.data?.turn !== active.turn || event.data?.step !== active.step || active.phase !== "open") {
          return invalidState(state);
        }
        let raw = event.data.usage;
        if (raw == null) raw = streamUsage(event.data.stream);
        if (raw == null) raw = active.sample;
        const sample = storedSample(raw);
        const route = messageAttemptRoute(state.route, event.data.message);
        const closed = completeAttempt(state, active, sample, route);
        if (closed === undefined) return invalidState(state);
        return { ...closed, active: { ...closed.active, phase: "settled", settledBy: "message" } };
      }
      case "llm/retry": {
        if (event.data?.turn !== active.turn || event.data?.step !== active.step || active.phase === "idle") {
          return invalidState(state);
        }
        if (active.phase === "settled") return invalidState(state);
        let next = state;
        let current = active;
        if (active.phase === "open") {
          const closed = completeAttempt(state, active, active.sample, state.route);
          if (closed === undefined) return invalidState(state);
          next = closed;
          current = closed.active;
        }
        return { ...next, active: { ...current, phase: "settled", settledBy: "retry" } };
      }
      case "llm/retry-started": {
        if (event.data?.turn !== active.turn || event.data?.step !== active.step
          || active.phase !== "settled" || active.settledBy !== "retry") {
          return invalidState(state);
        }
        return { ...state, active: { ...active, phase: "open", sample: null, settledBy: null } };
      }
      case "step/end": {
        if (event.data?.turn !== active.turn || event.data?.step !== active.step || active.phase === "idle") {
          return invalidState(state);
        }
        let next = state;
        let current = active;
        if (active.phase === "open") {
          const closed = completeAttempt(state, active, active.sample, state.route);
          if (closed === undefined) return invalidState(state);
          next = closed;
          current = closed.active;
        }
        return {
          ...next,
          active: { ...current, phase: "idle", step: null, sample: null, settledBy: null }
        };
      }
      default:
        return state;
    }
  },
  wire: {
    summary: false,
    viewSchema: turnTokenAttemptsViewSchema,
    view: viewOf
  }
};
