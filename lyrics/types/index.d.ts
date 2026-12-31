export type Track = {
  isPlaying: boolean
  name: string
  artist: string
  album: string
  duration: number
}

export type PlayerView =
  | { kind: 'loading' }
  | { kind: 'closed' }
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'track'; track: Track }

export type LinesProps = {
  rows: { index: number; at: number; words: string }[]
  sung: number
}

export type LyricLine = { at: number; words: string }

export type Lyrics = {
  key: string
  status: 'loading' | 'ready' | 'instrumental' | 'missing' | 'failed'
  lines: LyricLine[]
  plain: string
} | null

declare module 'claude-code' {
  interface PluginState {
    'synced-lyrics': {
      view: Shaped<PlayerView>
      lyrics: Shaped<Lyrics>
      activeLine: number
      isWhole: boolean
    }
  }
}
