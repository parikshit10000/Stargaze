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
  /**
   * What the helper found, in plain words, from its final report ("3 bugs in
   * the parser"). Done cards read "Found: <found>"; failed or stopped cards
   * show it as is ("Stopped early"). Absent means today's look.
   */
  found?: string
  /**
   * A running helper that is blocked until the person answers (a permission
   * prompt for its next step). The card then reads "Needs you" in amber and
   * draws still, instead of looking busy. Absent or false means today's look.
   */
  waiting?: boolean
  /** What it waits for, in plain words ("OK to search files?"). Default: "approve a step". */
  waitingText?: string
}

/**
 * What the crab's body says. One pose per meaning; `wave` belongs to "needs
 * you" alone. Drawn from the POSES registry in art.ts; picked by poseOf().
 */
export type Pose =
  | 'think' | 'read' | 'hammer' | 'type' | 'search' // working
  | 'cheer' | 'slump' // a result
  | 'wave' | 'plan' // the person's turn to act
  | 'clock' | 'dizzy' // loops: waiting for the next round, going in circles
  | 'ready' | 'asleep' | 'stopped' // rest

/** What Claude really did this turn (main agent only), for "Read 4 files · changed 2 · 1 command failed". */
export interface Facts {
  /** Distinct files read, distinct files changed, commands run, steps that failed. */
  read: number
  changed: number
  ran: number
  failed: number
}

/** How one loop round ended. `checked`: a fixed-time loop, which does not say whether anything was new. */
export type Round = 'quiet' | 'checked' | 'changed' | 'failed'

/** A /loop in this chat, or absent when none runs. */
export interface Loop {
  /** `self-paced`: Claude picks each wait (ScheduleWakeup). `fixed`: a cron job. */
  kind: 'self-paced' | 'fixed'
  /** The round now running, or the last one that ran; 1 for the first. */
  round: number
  /** ms since epoch of the next round; null while a round runs or when unknown. */
  nextAt: number | null
  /** Finished rounds, oldest first, at most 24. */
  rounds: Round[]
  /** Failed rounds in a row, up to now. 3 or more draws the dizzy crab. */
  failedInRow: number
}

/** "Where was I?": shown on Ready when the person comes back after 10 minutes. */
export interface Recap {
  asked: string
  changed: number
  next?: string
}

/** One other open chat, for the crab row. */
export interface OtherChat {
  session: string
  title: string
  pose: Pose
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
  /** One short line: the error state ("the request failed"), or a step that failed mid-turn, in plain words ("That command didn't work"). */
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
  /**
   * $.session id. The strip carries it as id="cra-s-<sid>" so each panel's
   * sky can follow its own session. Absent means no id.
   */
  session?: string
  /** 0..100 chat (context window) fill, or null before the first measure. */
  contextPct?: number | null
  /**
   * Draw the "Chat N% full" chip. Off by default: the owner decided (11 Dec)
   * that the star sky carries how full the chat is, with no words for it on
   * the strip. The gallery shows the chip as an option. "chat nearly full"
   * on the Done/idle receipt (85 %+) does not depend on this.
   */
  chatChip?: boolean
  /** ms since epoch when the current wait began (phase 'waiting'). */
  waitingSince?: number
  /** Clock time the wait began, as the person reads it ("14:02"). */
  waitingSinceText?: string
  /** idle only: true after a long quiet spell; the crab sleeps. */
  dozing?: boolean
  /** Counted this turn; absent before the first tool call. */
  facts?: Facts
  /** Whole minutes with no news while thinking/working, from 3 on. Never said while waiting on the person. */
  quietMin?: number
  /** thinking/working: how much longer, in words, and a shorter form (hooks/eta.ts). */
  eta?: { long: string; short: string }
  /** The same step with the same input failed this many times in a row (3 or more). */
  repeats?: number
  /** Which working pose fits the tool now running (read, hammer, type, search). Absent: think. */
  doing?: 'read' | 'hammer' | 'type' | 'search'
  /** A reaction that holds for 2 s after a result: cheer (tests passed), slump (a step failed). */
  reaction?: 'cheer' | 'slump'
  /** waiting only: a plan is ready and wants a yes or no. */
  planReady?: boolean
  loop?: Loop
  recap?: Recap
  /** Usage limit, only from 75% on: percent used and the reset time as the person reads it ("3:00 PM"). */
  limit?: { pct: number; resets?: string }
  /** Other open chats with something to show, at most 6; `more` counts the rest. */
  others?: { chats: OtherChat[]; more: number }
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
  /** Length of the last finished turn (ms), for the status-bar "Done · 2:14". */
  lastTurnMs?: number
  /** The chat's title, for the other chats' crab row. Stays on 127.0.0.1. */
  title?: string
  /** What this chat's crab does now, for the other chats' crab row. */
  pose?: Pose
}

/** Body of GET http://127.0.0.1:48777/sessions: every chat that posted lately, newest first. */
export interface SessionsReply {
  sessions: { session: string; title: string; pose: Pose; phase: Phase; at: number }[]
}
