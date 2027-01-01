import type { Playlist } from '../types'

const LINK =
  /(?:https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?|spotify:)(playlist|album|artist)[/:]([A-Za-z0-9]{10,40})(?:\?\S*)?/

/** Reads a pasted Spotify link; words typed beside it are the name to use. */
export const readLink = (text: string): Playlist | null => {
  const match = LINK.exec(text)
  if (match === null) return null
  const [link, kind, id] = match

  return {
    uri: `spotify:${kind}:${id}`,
    name: text.replace(link, '').trim(),
  }
}

/** Where Spotify tells the public name of what a link leads to. */
export const nameUrl = (uri: string) =>
  `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${uri.split(':').slice(1).join('/')}`)}`

/** What the store holds came from an earlier version or by hand: check it. */
export const asPlaylists = (value: unknown): Playlist[] =>
  Array.isArray(value)
    ? value.filter(
        (one): one is Playlist =>
          typeof one?.name === 'string' &&
          typeof one?.uri === 'string' &&
          /^spotify:(playlist|album|artist):[A-Za-z0-9]+$/.test(one.uri),
      )
    : []

export const asPins = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

/** Pinned playlists first, in the order they were pinned; the rest as they came. */
export const pinnedFirst = (list: Playlist[], pins: readonly string[]): Playlist[] => [
  ...pins.flatMap(uri => list.filter(one => one.uri === uri)),
  ...list.filter(one => !pins.includes(one.uri)),
]
