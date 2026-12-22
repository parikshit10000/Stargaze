export type Reader = {
  /** idle | loading | playing | paused */
  phase: string
  chunk: number
  chunks: number
}

declare module 'claude-code' {
  interface PluginState {
    'read-aloud-controls': { reader: Reader; isHidden: boolean; isAlways: boolean }
  }
}
