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
}

declare module 'claude-code' {
  interface PluginState {
    'live-feedback': {
      live: Shaped<LiveState>
      helpers: Shaped<LiveHelper[]>
      /** A one-second tick, read by the terminal band for its timer, and by the
       *  drawn band while Done, for its one redraw after the hop. */
      tick: number
      /** Helper counts for the band: written only when a count moves, so a
       *  helper's token refresh does not redraw the strip. */
      counts: { running: number; total: number }
    }
  }
}
