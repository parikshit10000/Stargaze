// Shared shapes for the live-feedback mod. Both register.tsx (state) and
// art.ts (drawing) import from here. Change a shape only together with
// docs/DESIGN.md, the companion server (vscode-extension/extension.js) and
// the sky (vscode-extension/inject/sky.js).

/** What Claude is doing, as the person should read it at a glance. */
export type Phase = 'idle' | 'thinking' | 'working' | 'waiting' | 'done' | 'error'

/** How the conversation is going, from the person's own words (no model call). */
export type Mood = 'good' | 'neutral' | 'bad'

/** Why Claude is waiting on the person. */
export type WaitingFor = 'permission' | 'question' | 'other'

/** One step of the step trail, used when Claude keeps no to-do list. */
export type Step = 'think' | 'read' | 'edit' | 'run' | 'reply'

/** Costume a helper crab wears, picked from the helper's type and description. */
export type Role = 'explorer' | 'reviewer' | 'tester' | 'developer' | 'designer' | 'planner' | 'general'

export type HelperStatus = 'running' | 'done' | 'failed' | 'stopped'

export interface Task {
  label: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface Helper {
  /** agentId when known, else the tool_use_id of the spawn. */
  id: string
  agentId?: string
  /** Short title from the spawn's description ("Review the parser"). */
  title: string
  role: Role
  /** subagent type as given at spawn ("Explore", "general-purpose", ...). */
  type?: string
  /** Full model id; art.ts shortens it for the badge. */
  model?: string
  status: HelperStatus
  /** ms since epoch ($.clock.now()). */
  startedAt: number
  endedAt?: number
  tokens: number
  /** USD, when $.agent.list() reports it. */
  cost?: number
  /** Running token totals, oldest first, at most 24, for the sparkline. */
  samples: number[]
  /** What it is doing now, when $.agent.list() says ("Reading src/a.ts"). */
  activity?: string
}

/** Everything the status strip draws. Pure data: art.ts must not read clocks. */
export interface StripModel {
  phase: Phase
  waitingFor?: WaitingFor
  mood: Mood
  /** ms since epoch when this turn started; null when idle with no turn yet. */
  turnStartedAt: number | null
  /** ms since epoch at render time; used once, for the in-SVG timer offset. */
  now: number
  /** Length of the last finished turn, for "Done · took 2:14". */
  lastTurnMs?: number
  /** Claude's own to-do list (TodoWrite / task tools), or null when there is none. */
  tasks: Task[] | null
  /** The step trail, lit by real tool calls; used when tasks is null. */
  step: Step | null
  /** Steps reached this turn, in order, for the trail. */
  stepsSeen: Step[]
  helpers: { running: number; total: number }
  /** Distinct files Claude edited or wrote this turn. */
  filesChanged: number
  /** One short line for the error state ("A step failed: Bash"). */
  errorText?: string
  /**
   * thinking/working: plain words for what Claude is doing right now
   * ("Reading extension.js", "Running the tests"). At most 60 characters.
   * Never a raw command. Absent means today's look.
   */
  nowText?: string
  /**
   * waiting: what the wait is asking, in plain words ("OK to edit
   * extension.js?", "OK to run: Run the tests?", "Claude asks: Which colour?").
   * At most 80 characters. Absent means the plain "Needs you".
   */
  waitingText?: string
  /**
   * true while phase is 'idle' right after the person pressed Stop, until the
   * next prompt or 20 s. Drawn calm and grey ("Stopped · as you asked"), never red.
   */
  stopped?: boolean
  /**
   * Basenames of the files changed this turn, in order, at most 8. Filled for
   * done and for idle after a done (the receipt), cleared on the next prompt.
   * Receipt rule: idle && !stopped && typeof lastTurnMs === 'number'.
   */
  changedFiles?: string[]
}

/** Events the sky reacts to with a one-off "moment". */
export type LiveEvent =
  | 'reply-done'   // a turn ended with an answer
  | 'tasks-done'   // the whole to-do list is complete
  | 'task-done'    // one to-do item completed
  | 'helper-start'
  | 'helper-done'
  | 'needs-you'    // Claude started waiting on the person
  | 'error'        // a turn ended in an error, refusal or abort, or a tool failed

/** Body of POST http://127.0.0.1:48777/live (see docs/DESIGN.md). */
export interface LivePayload {
  v: 1
  /** $.session id; the server keeps the most recent session's state. */
  session: string
  cwd: string
  /** Rises with every post from this session. */
  seq: number
  phase: Phase
  waitingFor?: WaitingFor
  mood: Mood
  /** 0..100, or null before the first measure. */
  contextPct: number | null
  tasks: { done: number; total: number } | null
  helpers: { id: string; role: Role; status: HelperStatus; tokens: number }[]
  filesChanged: number
  turnStartedAt: number | null
  /** Set on the post that reports a moment; at most one per post. */
  event?: LiveEvent
  /**
   * While phase is 'waiting': what the wait is asking, in plain words
   * (same text as StripModel.waitingText). The companion shows it in the
   * status-bar tooltip. Never a raw command.
   */
  waitingText?: string
}
