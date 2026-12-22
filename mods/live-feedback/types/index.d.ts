// State this mod keeps in $.state (see docs/DESIGN.md, "Events -> state").
//
// `claude plugin validate` wants this contract self-contained (no import),
// so the shapes it needs are written out here. They are copies of the ones
// in hooks/model.ts: change both together.

export type LivePhase = 'idle' | 'thinking' | 'working' | 'waiting' | 'done' | 'error'
export type LiveMood = 'good' | 'neutral' | 'bad'
export type LiveWaitingFor = 'permission' | 'question' | 'other'
export type LiveStep = 'think' | 'read' | 'edit' | 'run' | 'reply'
export type LiveRole = 'explorer' | 'reviewer' | 'tester' | 'developer' | 'designer' | 'planner' | 'general'

/** A to-do item as Claude's own task tools report it; `id` from TaskCreate. */
export type TaskItem = {
  label: string
  status: 'pending' | 'in_progress' | 'completed'
  id?: string
}

/** Same shape as Helper in hooks/model.ts. */
export type LiveHelper = {
  id: string
  agentId?: string
  title: string
  role: LiveRole
  type?: string
  model?: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  tokens: number
  cost?: number
  samples: number[]
  activity?: string
  /** What the helper found, from its report: one plain sentence, cut to 70 characters.
   *  Kept inside the mod; never posted to the companion. */
  found?: string
}

/** Everything the strip and the companion post are built from. */
export type LiveState = {
  phase: LivePhase
  waitingFor?: LiveWaitingFor
  /** The phase to go back to when a wait on the person ends. */
  beforeWait?: LivePhase
  mood: LiveMood
  /** Prompts since the mood was last set by the person's words. */
  moodAge: number
  turnStartedAt: number | null
  lastTurnMs?: number
  tasks: TaskItem[] | null
  step: LiveStep | null
  stepsSeen: LiveStep[]
  /** Distinct files edited or written this turn. */
  files: string[]
  errorText?: string
  contextPct: number | null
  /** Something happened this session: the strip shows even when idle. */
  touched: boolean
  /** Rises at each turn start; timers check it so they never act on a later turn. */
  turn: number
  /** The turn in which the Helpers pane was last opened by this mod. */
  paneTurn: number
  /** Plain words for what Claude is doing now ("Reading extension.js"); never a raw command. */
  nowText?: string
  /** When nowText was set (ms since epoch): a newer phrase waits until it is 1.5 s old. */
  nowAt?: number
  /** While waiting: what the wait asks ("OK to edit extension.js?"). */
  waitingText?: string
  /** The person pressed Stop: a calm, grey idle until the next prompt or 20 s. */
  stopped?: boolean
  /** While waiting: when this wait began (ms, same clock as now). */
  waitingSince?: number
  /** Idle: 10 quiet minutes after a turn ended; the crab sleeps. */
  dozing?: boolean
  /** What Claude really did this turn (main agent only); absent before the first tool call. */
  seen?: { read: string[]; changed: string[]; ran: number; failed: number }
  /** Which working pose fits the step shown in nowText; it moves with it. */
  doing?: 'read' | 'hammer' | 'type' | 'search'
  /** A result just now: cleared after 2 s. */
  reaction?: 'cheer' | 'slump'
  /** How much longer, in words; written only when the words change (hooks/eta.ts). */
  eta?: { long: string; short: string }
  /** Whole minutes with no news, from 3 on. */
  quietMin?: number
  /** Times the same step with the same input failed in a row, from 1. */
  repeats?: number
  /** While waiting: a plan wants a yes or no. */
  planReady?: boolean
  /** The most used limit window, from 75% on. */
  limit?: { pct: number; resets?: string; /** ms since epoch: gone from the strip after it */ until?: number }
}

/** The loop in this chat. Survives a reload of the mod. */
export type LoopState = {
  kind: 'self-paced' | 'fixed'
  /** The recurring cron jobs that drive a fixed loop. */
  ids: string[]
  round: number
  /** When the next round is due (ms); null while unknown. */
  nextAt: number | null
  /** Set by the running round: when the round after it is due. */
  dueAt?: number
  /** What the running round said of itself (ScheduleWakeup noop). */
  noop?: boolean
  /** Finished rounds, oldest first, at most 24. */
  rounds: ('quiet' | 'checked' | 'changed' | 'failed')[]
  failedInRow: number
  /** A round runs now; false while the loop waits, also during a typed prompt. */
  isRunning: boolean
}

/** Where the chat was, for "Where was I?". Kept with the conversation. */
export type Memo = {
  /** The chat's title as Claude Code has it. */
  title?: string
  /** The first typed line, the title until there is one. */
  first?: string
  /** The first line of the last typed prompt. */
  asked?: string
  /** Files changed by the turn that ended at endedAt. */
  changed: number
  next?: string
  endedAt?: number
}

export type LivePose =
  | 'think' | 'read' | 'hammer' | 'type' | 'search'
  | 'cheer' | 'slump'
  | 'wave' | 'plan'
  | 'clock' | 'dizzy'
  | 'ready' | 'asleep' | 'stopped'

/** What the companion says: whether it answers, and the other open chats. */
export type Near = {
  isUp: boolean
  chats: { session: string; title: string; pose: LivePose; isWaiting: boolean }[]
  more: number
}

declare module 'claude-code' {
  interface PluginState {
    'live-feedback': {
      live: Shaped<LiveState>
      helpers: Shaped<LiveHelper[]>
      loop: Shaped<LoopState | null>
      memo: Shaped<Memo>
      near: Shaped<Near>
      /** A one-second tick, read by the terminal band for its timer, by the
       *  drawn band while Done, for its one redraw after the hop, and by the
       *  Helpers pane while a helper runs (a running card's clock is plain text). */
      tick: number
      /** Helper counts for the band: written only when a count moves, so a
       *  helper's token refresh does not redraw the strip. */
      counts: { running: number; total: number }
    }
  }
}
