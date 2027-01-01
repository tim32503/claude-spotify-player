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

export type SliderProps = {
  value: number
  max: number
  color: string
  isThin: boolean
  hasTimes: boolean
}

export type Cover = { url: string; png: string } | null

declare module 'claude-code' {
  interface PluginState {
    sidetrack: {
      view: Shaped<PlayerView>
      cover: Shaped<Cover>
      position: number
      playlists: Playlist[]
      pins: string[]
      isPickerOn: boolean
      account: Account
      hasClientId: boolean
      isAgreed: boolean
      isErasing: boolean
      library: Playlist[]
      isLibraryWhole: boolean
      isManagerOn: boolean
      playing: string
      search: Search
      isSearchOn: boolean
      like: Like
      repeatMode: RepeatMode | null
    }
  }
}
