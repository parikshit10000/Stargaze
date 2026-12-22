// How much longer? Three sources, the most certain first:
//   1. a time limit the person gave ("you have 20 minutes"): counted down, exact;
//   2. Claude's to-do list: the pace so far times what is left;
//   3. how long this person's past jobs took: a time that 4 in 5 of the jobs
//      that got this far stayed under.
// A single "about N min" from (3) was off by a factor of 3.5 when tried on past
// chats, while the "under" held 79% of the time. So (3) only ever says "likely under".

export interface Limit {
  /** ms since epoch */
  at: number
  minutes: number
}

/** The to-do list's pace, in ms of work (waits on the person left out). */
export interface Pace {
  start: number
  from: number
  done: number
  last: number
}

export interface Eta {
  long: string
  short: string
}

/** One past job: when it began (ms) and how many seconds of work it took. */
export type PastJob = [number, number]

export const PAST_MAX = 300
const PAST_MIN = 20 // fewer jobs than this say nothing
const ALIKE_MIN = 12 // jobs that got at least this far
const HELD = 0.8
const MIN = 60_000
const LIMIT_MAX = 8 * 60 // minutes; "within 24 hours" is not about this job
const STEPS = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240] // minutes

const SAID = /\b(?:only have|you have|you['’]ve got|you got|(?:finish|done|ready)(?: \w+){0,3} (?:in|within))\s+(?:(?:only|about|just|around|roughly|up to|at most|max|maximum) ){0,2}(\d{1,3}|half an|an)\s*(min(?:ute)?s?|hours?|hrs?)\b/gi
const ASKED = /(?:^|[.!?\n])\s*(?:why|how|what|when|where|who|is|are|was|were|did|does)\b[^.!?\n]*$/i // "Why are the tests done in 10 minutes?" sets no limit
const PASTED = /<(pasted_content[\w-]*)[^>]*>[\s\S]*?<\/\1[^>]*>/g

/** The last time limit the person typed, or undefined. Pasted text is not theirs. */
export function limitIn(text: string, now: number): Limit | undefined {
  const own = text.replace(PASTED, ' ')
  const said = [...own.matchAll(SAID)].filter(m => !ASKED.test(own.slice(0, m.index))).pop()
  if (!said) return undefined
  const [, n = '', unit = ''] = said
  const minutes = (/^half/i.test(n) ? 0.5 : /^an/i.test(n) ? 1 : Number(n)) * (/^h/i.test(unit) ? 60 : 1)
  return minutes >= 1 && minutes <= LIMIT_MAX ? { at: now + minutes * MIN, minutes } : undefined
}

export function paceOf(was: Pace | undefined, done: number, worked: number): Pace {
  if (!was || done < was.done) return { start: worked, from: done, done, last: worked }
  return done > was.done ? { ...was, done, last: worked } : was
}

export const span = (min: number): string => (min < 60 ? `${min} min` : min === 60 ? '1 hour' : `${min / 60} hours`)

function likely(past: PastJob[], worked: number): Eta | undefined {
  if (past.length < PAST_MIN) return undefined
  const left = past.map(j => j[1] * 1000 - worked).filter(ms => ms > 0).sort((a, b) => a - b)
  const bound = left.length < ALIKE_MIN ? Infinity : left[Math.min(left.length - 1, Math.floor(HELD * left.length))] ?? Infinity
  const step = STEPS.find(m => bound <= m * MIN)
  return step === undefined
    ? { long: 'longer than most jobs', short: 'a long one' }
    : { long: `likely under ${span(step)} more`, short: `under ${span(step)}` }
}

export function etaOf(x: {
  now: number
  /** ms of work so far, waits on the person left out */
  worked: number
  limit?: Limit
  tasks?: { total: number; pace: Pace }
  past: PastJob[]
}): Eta | undefined {
  if (x.limit) {
    const left = x.limit.at - x.now
    const own = span(x.limit.minutes)
    if (left <= 0) {
      const over = Math.floor(-left / MIN)
      return over < 1 ? { long: `your ${own} is up`, short: 'time is up' } : { long: `${over} min over your ${own}`, short: `${over} min over` }
    }
    const min = Math.ceil(left / MIN)
    return min <= 1 ? { long: `under 1 min left of your ${own}`, short: 'under 1 min left' } : { long: `${min} min left of your ${own}`, short: `${min} min left` }
  }
  if (x.tasks) {
    const { pace, total } = x.tasks
    const did = pace.done - pace.from
    if (did >= 2 && total > pace.done) {
      const left = ((pace.last - pace.start) / did) * (total - pace.done) - (x.worked - pace.last)
      const min = Math.ceil(left / MIN)
      if (left > 0) return min <= 1 ? { long: 'about 1 min left', short: 'about 1 min' } : { long: `about ${min} min left`, short: `about ${min} min` }
      // the last tasks take longer than the first did: that pace says nothing now
    }
  }
  return likely(x.past, x.worked)
}

/** Past jobs with this one added; a job that went on replaces its shorter self. */
export function withJob(past: PastJob[], start: number, seconds: number): PastJob[] {
  return [...past.filter(j => j[0] !== start), [start, Math.round(seconds)] as PastJob].slice(-PAST_MAX)
}

/** What the store holds, if it is what this file wrote. */
export function readPast(value: unknown): PastJob[] {
  return Array.isArray(value)
    ? value.filter((j): j is PastJob => Array.isArray(j) && Number.isFinite(j[0]) && Number.isFinite(j[1]) && j[1] > 0).slice(-PAST_MAX)
    : []
}
