export type Track = {
  isPlaying: boolean
  name: string
  artist: string
  album: string
  artUrl: string
  duration: number
  volume: number
  isShuffling: boolean
  isRepeating: boolean
  uri: string
}

export type PlayerView =
  | { kind: 'loading' }
  | { kind: 'closed' }
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'track'; track: Track }

export type Playlist = { uri: string; name: string }

export type SearchHit = {
  kind: 'track' | 'album' | 'playlist'
  name: string
  uri: string
  by: string
  context: string
}

/** `isLiked` is null while unknown: not asked yet, or not allowed to ask. */
export type Like = { uri: string; isLiked: boolean | null }

export type Search = {
  words: string
  status: 'none' | 'loading' | 'ready' | 'failed'
  hits: SearchHit[]
}

export type RepeatMode = 'off' | 'context' | 'track'

export type Account = { status: 'out' | 'waiting' | 'in'; problem: string }

/** `key` counts semitones up from C. */
export type Tempo = { bpm: number; key: number; isMajor: boolean }

export type DjSong = { uri: string; name: string; by: string; tempo: Tempo | null }

/** What the next song is matched on first. */
export type DjOrder = 'bpm' | 'key'

export type Dj = {
  status: 'off' | 'loading' | 'on'
  problem: string
  /** The name of the playlist the songs come from. */
  from: string
  songs: DjSong[]
  /** Songs left out for want of data. */
  skipped: number
}

export type SliderProps = {
  value: number
  max: number
  color: string
  isThin: boolean
  hasTimes: boolean
}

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

export type Cover = { url: string; png: string } | null

declare module 'claude-code' {
  interface PluginState {
    'spotify-player': {
      view: Shaped<PlayerView>
      cover: Shaped<Cover>
      lyrics: Shaped<Lyrics>
      activeLine: number
      position: number
      isLyricsOn: boolean
      isLyricsWhole: boolean
      playlists: Playlist[]
      pins: string[]
      isPickerOn: boolean
      account: Account
      hasClientId: boolean
      library: Playlist[]
      isLibraryWhole: boolean
      isManagerOn: boolean
      playing: string
      search: Search
      isSearchOn: boolean
      like: Like
      repeatMode: RepeatMode | null
      isDjOn: boolean
      dj: Shaped<Dj>
      djOrder: DjOrder
    }
  }
}
