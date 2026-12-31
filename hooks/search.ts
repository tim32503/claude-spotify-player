import type { SearchHit } from '../types'

const URI = /^spotify:(track|album|playlist):[A-Za-z0-9]+$/
const SHOWN = { track: 5, album: 3, playlist: 3 }

type Item = {
  name?: unknown
  uri?: unknown
  artists?: { name?: unknown }[]
  album?: { uri?: unknown }
  owner?: { display_name?: unknown }
} | null

type Answer = Record<'tracks' | 'albums' | 'playlists', { items?: Item[] } | undefined>

export const searchPath = (words: string) =>
  `/search?type=track,album,playlist&limit=5&q=${encodeURIComponent(words.slice(0, 250))}`

const hits = (kind: SearchHit['kind'], items: Item[] = []): SearchHit[] =>
  items
    .flatMap(item => {
      if (typeof item?.name !== 'string' || typeof item.uri !== 'string' || !URI.test(item.uri)) return []
      const by =
        kind === 'playlist'
          ? [item.owner?.display_name]
          : (item.artists ?? []).map(artist => artist?.name)
      const album = item.album?.uri

      return [
        {
          kind,
          name: item.name,
          uri: item.uri,
          by: by.filter(name => typeof name === 'string').join('、'),
          // A song played within its album goes on to the next one there.
          context: kind === 'track' && typeof album === 'string' && URI.test(album) ? album : '',
        },
      ]
    })
    .slice(0, SHOWN[kind])

export const readHits = (body: string): SearchHit[] => {
  const answer = JSON.parse(body) as Partial<Answer>

  return [
    ...hits('track', answer.tracks?.items),
    ...hits('album', answer.albums?.items),
    ...hits('playlist', answer.playlists?.items),
  ]
}
