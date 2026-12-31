import type { LyricLine, Track } from '../types'

// LRCLIB entry, as https://lrclib.net/api answers it.
type Entry = {
  duration?: number
  instrumental?: boolean
  syncedLyrics?: string | null
  plainLyrics?: string | null
}

export type Found = { lines: LyricLine[]; plain: string; isInstrumental: boolean }

const API = 'https://lrclib.net/api'
// Timings only fit the same recording, and versions differ in length.
const SAME_RECORDING_S = 3

const query = (fields: Record<string, string | number>) =>
  Object.entries(fields)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')

export const trackKey = (track: Track) => `${track.artist}\n${track.name}\n${track.duration}`

export const exactUrl = (track: Track) =>
  `${API}/get?${query({
    artist_name: track.artist,
    track_name: track.name,
    album_name: track.album,
    duration: track.duration,
  })}`

export const searchUrl = (track: Track) =>
  `${API}/search?${query({ artist_name: track.artist, track_name: track.name })}`

export const parseLrc = (text: string): LyricLine[] =>
  text
    .split('\n')
    .flatMap(row => {
      const words = row.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').trim()
      return [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)].map(stamp => ({
        at: Math.round((Number(stamp[1]) * 60 + Number(stamp[2])) * 1000),
        words,
      }))
    })
    .sort((a, b) => a.at - b.at)

export const pick = (body: string, duration: number): Found | null => {
  const answer = JSON.parse(body) as Entry | Entry[]
  const gap = (entry: Entry) => Math.abs((entry.duration ?? 0) - duration)
  const entries = (Array.isArray(answer) ? answer : [answer]).sort((a, b) => gap(a) - gap(b))
  const same = entries.filter(entry => gap(entry) <= SAME_RECORDING_S)

  const best = same.find(e => e.syncedLyrics) ?? entries.find(e => e.plainLyrics) ?? same.find(e => e.instrumental)
  if (best === undefined) return null

  return {
    lines: same.includes(best) ? parseLrc(best.syncedLyrics ?? '') : [],
    plain: best.plainLyrics ?? '',
    isInstrumental: best.instrumental === true,
  }
}

/** Index of the line being sung at `ms`, or -1 before the first. */
export const lineAt = (lines: readonly LyricLine[], ms: number) =>
  lines.findLastIndex(line => line.at <= ms)
