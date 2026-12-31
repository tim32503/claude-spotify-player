import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { keyGap, mix, readSongs, tempoGap, unique } from '../hooks/dj'
import type { DjSong, Tempo } from '../types'

const major = (bpm: number, key: number): Tempo => ({ bpm, key, isMajor: true })
const minor = (bpm: number, key: number): Tempo => ({ bpm, key, isMajor: false })
const song = (name: string, tempo: Tempo | null): DjSong => ({ uri: `spotify:track:${name}`, name, by: '', tempo })
const names = (songs: readonly DjSong[]) => songs.map(one => one.name).join(' ')

test('measures tempo and key the way a DJ does', () => {
  expect(Math.round(tempoGap(100, 108) * 100)).toBe(8)
  expect(Math.round(tempoGap(108, 100) * 100)).toBe(8)
  expect(tempoGap(60, 120)).toBe(0)
  // C major with A minor, G major, F# major.
  expect(keyGap(major(1, 0), minor(1, 9))).toBe(1)
  expect(keyGap(major(1, 0), major(1, 7))).toBe(1)
  expect(keyGap(major(1, 0), major(1, 6))).toBe(6)
})

test('puts tempo or key first, and never runs dry', () => {
  const songs = [song('far', major(180, 6)), song('key', major(150, 0)), song('tempo', major(121, 3)), song('none', null)]
  expect(names(mix(major(120, 0), songs, 'bpm', 10))).toBe('tempo key far')
  expect(names(mix(major(120, 0), songs, 'key', 10))).toBe('key tempo far')
  expect(names(mix(null, songs, 'bpm', 2)).split(' ').length).toBe(2)
})

test('reads both names of a playlist entry, and drops repeats', () => {
  const page = readSongs(JSON.stringify({
    items: [
      null,
      { item: { name: 'A', uri: 'spotify:track:a1', artists: [{ name: 'X' }, null] } },
      { track: { name: 'B', uri: 'spotify:track:b1' } },
      { item: { name: 'Again', uri: 'spotify:track:b1' } },
      { item: { name: 'a', uri: 'spotify:track:a2', artists: [{ name: 'x' }] } },
      { item: { name: 'Talk', uri: 'spotify:episode:e1' } },
      { item: { name: 'Mine', uri: 'spotify:local:x' } },
    ],
    next: 'more',
  }))
  expect(page.hasMore).toBe(true)
  expect(names(unique(page.songs, null))).toBe('A B')
  expect(names(unique(page.songs, page.songs[0]!))).toBe('B')
})

const PANE = {
  plugin: 'spotify-player',
  component: 'Pane',
  requestId: 'spotify',
  props: {
    title: 'Spotify',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const LIST = 'spotify:playlist:abcdefghij'
const answered = (body: unknown, status = 200) => ({
  value: { status, ok: status < 300, headers: {}, text: body === null ? '' : JSON.stringify(body) },
})

const FEATURES: Record<string, object> = {
  now: { tempo: 120, key: 0, mode: 1 },
  near: { tempo: 122, key: 6, mode: 1 },
  tune: { tempo: 160, key: 0, mode: 1 },
}

/** Spotify and ReccoBeats, with `now` playing 13 seconds in. */
const world = (on: On, status: { items?: number; play?: number; tempo?: number } = {}) => {
  const seen = { playing: 'now', calls: [] as string[], plays: [] as { uris: string[]; position_ms: number }[], scripts: [] as string[] }
  on('command.register', () => ({ value: { command: 'spotify' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'spotify', title: 'Spotify' }] as never }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const isKeychain = e.argv[0] === '/usr/bin/security'
    seen.scripts.push(e.argv[2] ?? '')
    const stdout = isKeychain
      ? btoa(JSON.stringify({ access: 'a', refresh: 'r', expiresAt: 9_999_999 }))
      : ['track', 'paused', seen.playing, 'X', 'Album', '', '182', '13000', '49', 'true', 'false', `spotify:track:${seen.playing}`].join('\u001f')

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('http.fetch', (_, e) => {
    seen.calls.push(e.url)
    if (e.url.includes('/me/playlists')) {
      return answered({ items: [{ name: 'Mix me', uri: LIST }, { name: 'Album', uri: 'spotify:album:abcdefghij' }], next: null })
    }
    if (e.url.includes('/items?')) {
      if (status.items !== undefined) return answered({}, status.items)
      const page = e.url.includes('offset=0') ? ['now', 'tune', 'gone'] : ['near']

      return answered({
        items: page.map(name => ({ item: { name, uri: `spotify:track:${name}`, artists: [{ name: 'X' }] } })),
        next: page.length > 1 ? 'more' : null,
      })
    }
    if (e.url.includes('reccobeats')) {
      if (status.tempo !== undefined) return answered({}, status.tempo)
      const ids = (e.url.split('ids=')[1] ?? '').split(',')

      return answered({
        content: ids.reverse().flatMap(id => (id in FEATURES ? [{ href: `https://open.spotify.com/track/${id}`, ...FEATURES[id] }] : [])),
      })
    }
    if (e.url.endsWith('/me/player/play')) {
      if (status.play !== undefined) return answered({}, status.play)
      seen.plays.push(JSON.parse(String(e.init?.body)))
      return answered(null, 204)
    }
    if (e.url.includes('/contains')) return answered([false])

    return answered({ repeat_state: 'track' })
  })

  return seen
}

const uris = (...all: string[]) => all.map(name => `spotify:track:${name}`).join()

test('mixes on from the song playing, on every surface', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: '0123456789abcdef0123456789abcdef' })
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()

  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    seen.playing = 'now'
    seen.plays.length = 0
    await time.advance(40_000)
    const ui = await $.ui.mount({ ...PANE, surface })
    if ((await ui.find({ key: 'dj-by-bpm' })) === undefined) await ui.press({ key: 'dj' })
    await time.settle()
    expect(await ui.find({ key: 'dj-spotify:album:abcdefghij' })).toBeUndefined()
    await ui.press({ key: `dj-${LIST}` })
    await time.settle()

    expect(seen.plays[0]?.uris.join()).toBe(uris('now', 'near', 'tune'))
    expect(seen.plays[0]?.position_ms).toBe(13_000)
    expect(seen.scripts.some(line => line.endsWith('set shuffling to false'))).toBe(true)
    expect(seen.calls.some(url => url.endsWith('/me/player/repeat?state=off'))).toBe(true)
    expect(await ui.find({ type: 'Text', text: /現在：120 BPM・C 大調/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /122 BPM・F# 大調/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /略過 1 首/ })).toBeDefined()

    await ui.press({ key: 'dj-by-key' })
    await time.settle()
    expect(seen.plays[1]?.uris.join()).toBe(uris('now', 'tune', 'near'))

    seen.playing = 'near'
    await time.advance(2000)
    expect(await ui.find({ type: 'Text', text: /這是最後一首/ })).toBeDefined()
    // Something else plays: the mix is over.
    seen.playing = 'other'
    await time.advance(2000)
    expect(await ui.find({ key: `dj-${LIST}` })).toBeDefined()
    await ui.press({ key: 'dj-by-bpm' })
    await time.settle()
    expect(seen.plays.length).toBe(2)
    await ui.unmount()
  }
  // Known songs, and the one without data, are asked about once.
  expect(seen.calls.filter(url => url.includes('reccobeats')).length).toBe(1)
})

for (const [name, status, words] of [
  ['the playlist is not theirs', { items: 403 }, /你自己建立或共同編輯/],
  ['no device is active', { play: 404 }, /先播放一首歌/],
  ['ReccoBeats is busy', { tempo: 429 }, /過一分鐘再試/],
] as const) {
  test(`says so when ${name}`, async ($, on) => {
    const time = mock.clock(on)
    mock.store(on, { clientId: '0123456789abcdef0123456789abcdef' })
    world(on, status)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await time.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'dj' })
    await time.settle()
    await ui.press({ key: `dj-${LIST}` })
    await time.settle()
    expect(await ui.find({ type: 'Text', text: words })).toBeDefined()
    expect(await ui.find({ key: `dj-${LIST}` })).toBeDefined()
    await ui.unmount()
  })
}
