import type { DjOrder, DjSong, Tempo } from '../types'

/** Tempos this close follow on without a jolt. */
const CLOSE = 0.08
const STEP = 0.04
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const SONG = /^spotify:track:([A-Za-z0-9]+)$/

export const songId = (uri: string) => SONG.exec(uri)?.[1] ?? ''

export const tempoLabel = ({ bpm, key, isMajor }: Tempo) =>
  `${Math.round(bpm)} BPM・${KEYS[key]} ${isMajor ? '大調' : '小調'}`

/** How far apart two tempos are, 0.08 for 8%. Half and double time count as the same. */
export const tempoGap = (a: number, b: number) => {
  const octaves = Math.log2(b / a)

  return 2 ** Math.abs(octaves - Math.round(octaves)) - 1
}

// The Camelot wheel DJs mix by: a minor key shares its hour with its relative
// major, and hours follow the circle of fifths (C major and A minor are 8).
const hour = ({ key, isMajor }: Tempo) => ((isMajor ? key : key + 3) * 7 + 7) % 12

/** Steps between two keys on the wheel; 0 and 1 sound in tune together. */
export const keyGap = (a: Tempo, b: Tempo) => {
  const apart = Math.abs(hour(a) - hour(b))

  return Math.min(apart, 12 - apart) + (a.isMajor === b.isMajor ? 0 : 1)
}

// Never refuses a song, only ranks it: a strict match runs dry within a few songs.
const rank = (a: Tempo, b: Tempo, order: DjOrder): [number, number, number] => {
  const tempo = tempoGap(a.bpm, b.bpm)
  const key = keyGap(a, b)

  return order === 'bpm'
    ? [Math.max(0, Math.ceil((tempo - CLOSE) / STEP)), key, tempo]
    : [Math.max(0, key - 1), tempo, key]
}

const isBefore = (a: readonly number[], b: readonly number[]) => {
  const at = a.findIndex((value, i) => value !== b[i])

  return at !== -1 && (a[at] ?? 0) < (b[at] ?? 0)
}

/** Orders songs so that each follows on from the one before it. */
export const mix = (from: Tempo | null, songs: readonly DjSong[], order: DjOrder, max: number): DjSong[] => {
  const left = songs.filter(song => song.tempo !== null)
  const mixed: DjSong[] = []
  let last = from
  while (left.length > 0 && mixed.length < max) {
    let best = 0
    if (last !== null) {
      let bestRank = rank(last, left[0]!.tempo!, order)
      for (let i = 1; i < left.length; i += 1) {
        const next = rank(last, left[i]!.tempo!, order)
        if (isBefore(next, bestRank)) [best, bestRank] = [i, next]
      }
    }
    const [song] = left.splice(best, 1)
    mixed.push(song!)
    last = song!.tempo
  }

  return mixed
}

export const songsPath = (uri: string, offset: number) =>
  `/playlists/${uri.split(':')[2]}/items?limit=50&offset=${offset}`

type Entry = { item?: unknown; track?: unknown } | null
type Item = { name?: unknown; uri?: unknown; artists?: ({ name?: unknown } | null)[] } | null | undefined

/** One page of a playlist, less its podcasts, local files and removed songs. */
export const readSongs = (body: string): { songs: DjSong[]; hasMore: boolean } => {
  const page = JSON.parse(body) as { items?: Entry[]; next?: unknown }

  return {
    songs: (page.items ?? []).flatMap(entry => {
      // `track` is what Spotify called it before February 2026.
      const item = (entry?.item ?? entry?.track) as Item
      if (typeof item?.name !== 'string' || typeof item.uri !== 'string' || songId(item.uri) === '') return []
      const by = (item.artists ?? []).map(artist => artist?.name).filter(name => typeof name === 'string')

      return [{ uri: item.uri, name: item.name, by: by.join('、'), tempo: null }]
    }),
    hasMore: typeof page.next === 'string',
  }
}

// One recording can be in a playlist under two IDs; back to back it is a repeat.
const sameSong = (song: DjSong) => `${song.name}\n${song.by.split(/[、,]/)[0]}`.toLowerCase()

/** Drops repeats, and the song the mix starts from. */
export const unique = (songs: readonly DjSong[], start: DjSong | null): DjSong[] => {
  const seen = new Set(start === null ? [] : [start.uri, sameSong(start)])

  return songs.filter(song => {
    if (seen.has(song.uri) || seen.has(sameSong(song))) return false
    seen.add(song.uri).add(sameSong(song))
    return true
  })
}

/** Where the mix is now; -1 once something else plays. */
export const placeIn = (songs: readonly DjSong[], uri: string, name: string) => {
  const at = songs.findIndex(song => song.uri === uri)

  // Spotify may play a song under another ID, the one licensed where the person is.
  return at === -1 ? songs.findIndex(song => song.name === name) : at
}
