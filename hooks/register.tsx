import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Account, Cover, Dj, DjOrder, DjSong, Like, LinesProps, LyricLine, Lyrics, PlayerView, Playlist, RepeatMode, Search, SearchHit, SliderProps, Track } from '../types'
import { callApi, isSetUp, isSignedIn, REDIRECT, setUp, signIn, signOut } from './auth'
import { mix, placeIn, readSongs, songId, songsPath, tempoLabel, unique } from './dj'
import { GREEN, heart, LOUDER, magnifier, microphone, NEXT, PAUSE, pin, PLAY, playlist, PREVIOUS, QUIETER, record, repeat, REPEAT_ONE, shuffle, sizeOf, TRASH } from './icons'
import { exactUrl, lineAt, pick, searchUrl, trackKey } from './lyrics'
import { asPins, asPlaylists, nameUrl, pinnedFirst, readLink } from './playlists'
import { readHits, searchPath } from './search'
import { loadTempos } from './tempo'

const PANE = 'spotify'
const TITLE = 'Spotify'
const POLL_MS = 2000
const LINE_MS = 300
const REPEAT_MS = 30_000
const LIBRARY_GLANCE = 6
const LIBRARY_MAX = 500
const DJ_READ_MAX = 500
const DJ_MAX = 100
const DJ_GLANCE = 5
const LINES_BEFORE = 2
const LINES_AFTER = 5
const PLAIN_GLANCE = 6
// Room for the eight lines shown, whatever they say, so what is below stays put.
const LINES_HEIGHT = 14
// The play button is 40 pixels, two rows of the desktop's 20.
const TRANSPORT_ROWS = 2

const view = atom(
  { plugin: 'spotify-player', key: 'view' } as const,
  { kind: 'loading' } as PlayerView,
  { shape: 'view-4' },
)
const cover = atom(
  { plugin: 'spotify-player', key: 'cover' } as const,
  null as Cover,
  { shape: 'cover-1' },
)
const lyrics = atom(
  { plugin: 'spotify-player', key: 'lyrics' } as const,
  null as Lyrics,
  { shape: 'lyrics-1' },
)
// Read while drawing only where nothing draws itself: a pane redrawn on a timer
// puts the focus back on the last button pressed, and scrolls up to it.
const position = atom({ plugin: 'spotify-player', key: 'position' } as const, 0)
const activeLine = atom({ plugin: 'spotify-player', key: 'activeLine' } as const, -1)
const isLyricsOn = atom({ plugin: 'spotify-player', key: 'isLyricsOn' } as const, false)
const isLyricsWhole = atom({ plugin: 'spotify-player', key: 'isLyricsWhole' } as const, false)
const playlists = atom({ plugin: 'spotify-player', key: 'playlists' } as const, [] as Playlist[])
const pins = atom({ plugin: 'spotify-player', key: 'pins' } as const, [] as string[])
const isPickerOn = atom({ plugin: 'spotify-player', key: 'isPickerOn' } as const, false)
const account = atom({ plugin: 'spotify-player', key: 'account' } as const, { status: 'out', problem: '' } as Account)
const hasClientId = atom({ plugin: 'spotify-player', key: 'hasClientId' } as const, true)
const library = atom({ plugin: 'spotify-player', key: 'library' } as const, [] as Playlist[])
const isLibraryWhole = atom({ plugin: 'spotify-player', key: 'isLibraryWhole' } as const, false)
const isManagerOn = atom({ plugin: 'spotify-player', key: 'isManagerOn' } as const, false)
const playing = atom({ plugin: 'spotify-player', key: 'playing' } as const, '')
const NO_SEARCH: Search = { words: '', status: 'none', hits: [] }
const search = atom({ plugin: 'spotify-player', key: 'search' } as const, NO_SEARCH)
const isSearchOn = atom({ plugin: 'spotify-player', key: 'isSearchOn' } as const, false)
const like = atom({ plugin: 'spotify-player', key: 'like' } as const, { uri: '', isLiked: null } as Like)
const NO_DJ: Dj = { status: 'off', problem: '', from: '', songs: [], skipped: 0 }
const isDjOn = atom({ plugin: 'spotify-player', key: 'isDjOn' } as const, false)
const dj = atom({ plugin: 'spotify-player', key: 'dj' } as const, NO_DJ, { shape: 'dj-1' })
const djOrder = atom({ plugin: 'spotify-player', key: 'djOrder' } as const, 'bpm' as DjOrder)
// Spotify's scripting knows on and off alone; the mode comes from the Web API.
const repeatMode = atom({ plugin: 'spotify-player', key: 'repeatMode' } as const, null as RepeatMode | null)

// Checking `is running` first keeps a poll from launching Spotify.
const STATUS = `
if application "Spotify" is not running then return "closed"
tell application "Spotify"
  if player state is stopped then return "idle"
  set sep to character id 31
  set t to current track
  set art to ""
  try
    set art to artwork url of t
  end try
  return "track" & sep & (player state as string) & sep & (name of t) & sep & (artist of t) & sep & (album of t) & sep & art & sep & ((duration of t) div 1000) & sep & ((player position) * 1000 div 1) & sep & sound volume & sep & shuffling & sep & repeating & sep & (spotify url of t)
end tell`

// Images are drawn from PNG only, and Spotify serves JPEG.
const FETCH_COVER = `
d=$(mktemp -d) || exit 1
trap 'rm -rf "$d"' EXIT
curl -fsS --max-time 10 -o "$d/in" -- "$1" &&
sips -s format png -Z 240 "$d/in" --out "$d/out.png" >/dev/null &&
base64 -i "$d/out.png"`

const tellSpotify = (command: string) =>
  `if application "Spotify" is running then tell application "Spotify" to ${command}`

const parse = (stdout: string): PlayerView => {
  const [kind, state, name, artist, album, artUrl, duration, , volume, shuffling, repeating, uri] =
    stdout.replace(/\n$/, '').split('\u001f')

  if (kind === 'closed' || kind === 'idle') return { kind }
  if (kind !== 'track') return { kind: 'error', message: '讀不懂 Spotify 的回應' }

  return {
    kind,
    track: {
      isPlaying: state === 'playing',
      name: name ?? '',
      artist: artist ?? '',
      album: album ?? '',
      artUrl: artUrl ?? '',
      duration: Number(duration) || 0,
      volume: Number(volume) || 0,
      isShuffling: shuffling === 'true',
      isRepeating: repeating === 'true',
      uri: uri ?? '',
    },
  }
}

const explain = (stderr: string): string =>
  stderr.includes('-1743')
    ? '沒有控制 Spotify 的權限。請到「系統設定 > 隱私權與安全性 > 自動化」允許。'
    : stderr.trim().slice(0, 200) || '無法連到 Spotify'

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

let isPolling = false
let coverUrl = ''

const loadCover = async ($: EngineInterface, url: string) => {
  if (url === coverUrl) return
  coverUrl = url
  if (!url.startsWith('https://i.scdn.co/')) return

  try {
    const { exitCode, stdout } = await $.process.run(['/bin/sh', '-c', FETCH_COVER, 'cover', url])
    if (exitCode !== 0 || coverUrl !== url) return
    const png = stdout.replace(/\s/g, '')
    await update($, cover, () => ({ url, png }))
  } catch {
    // The pane reads fine without a cover.
  }
}

// Where playback was at the last poll; the lyric line is worked out from it
// between polls.
let anchor: { ms: number; at: number; isPlaying: boolean } | null = null
let lyricsKey = ''
let repeatReadAt = 0
let searchCount = 0
let likeUri = ''
let djCount = 0

/** Where the song is now, in milliseconds, reckoned from the last poll. */
const playhead = async ($: EngineInterface) =>
  anchor === null ? 0 : anchor.ms + (anchor.isPlaying ? (await $.clock.now()) - anchor.at : 0)

const seekProps = (ms: number, seconds: number, isThin: boolean): SliderProps => ({
  value: Math.min(seconds, Math.floor(ms / 1000)),
  max: seconds,
  color: GREEN,
  hasTimes: true,
  isThin,
})

const linesProps = (all: readonly LyricLine[], ms: number): LinesProps => {
  const sung = lineAt(all, ms)
  const first = Math.max(0, sung - LINES_BEFORE)

  return {
    rows: all.slice(first, first + LINES_BEFORE + 1 + LINES_AFTER).map((row, i) => ({
      index: first + i,
      at: row.at,
      words: row.words || '♪',
    })),
    sung,
  }
}

const followLine = async ($: EngineInterface) => {
  if (anchor === null || !(await read($, isLyricsOn))) return
  const words = await read($, lyrics)
  if (words === null || words.lines.length === 0) return

  const line = lineAt(words.lines, await playhead($))
  if (line !== (await read($, activeLine))) await update($, activeLine, () => line)
}

const loadLyrics = async ($: EngineInterface, track: Track) => {
  const key = trackKey(track)
  if (key === lyricsKey || track.name === '' || !(await read($, isLyricsOn))) return
  lyricsKey = key
  const show = async (value: NonNullable<Lyrics>) => {
    if (lyricsKey === key) await update($, lyrics, () => value)
  }
  const empty = { key, lines: [], plain: '' }
  await show({ ...empty, status: 'loading' })
  await update($, isLyricsWhole, () => false)

  try {
    for (const url of [exactUrl(track), searchUrl(track)]) {
      const { ok, status, text } = await $.http.fetch(url, { timeoutMs: 15_000 })
      if (!ok && status !== 404) throw new Error(`LRCLIB answered ${status}`)
      const found = ok ? pick(text, track.duration) : null
      if (found === null) continue
      const outcome = found.lines.length > 0 || found.plain !== '' ? 'ready' : found.isInstrumental ? 'instrumental' : 'missing'
      if (outcome === 'missing') continue
      await show({ key, status: outcome, lines: found.lines, plain: found.plain })
      await followLine($)
      return
    }
    await show({ ...empty, status: 'missing' })
  } catch {
    await show({ ...empty, status: 'failed' })
  }
}

const setAccount = async ($: EngineInterface, status: Account['status'], problem = '') => {
  await update($, account, () => ({ status, problem }))
  if (status !== 'in') {
    await update($, repeatMode, () => null)
    await update($, like, () => ({ uri: '', isLiked: null }))
    likeUri = ''
  }
}

const EXPIRED = '登入已過期，請重新登入'

const loadLibrary = async ($: EngineInterface) => {
  try {
    const found: Playlist[] = []
    for (let offset = 0; offset < LIBRARY_MAX; offset += 50) {
      const answer = await callApi($, 'GET', `/me/playlists?limit=50&offset=${offset}`)
      if (answer === null) return await setAccount($, 'out', EXPIRED)
      if (!answer.ok) throw new Error(`Spotify 回應 ${answer.status}`)
      const page = JSON.parse(answer.text) as { items?: unknown; next?: string | null }
      found.push(...asPlaylists(page.items).map(({ name, uri }) => ({ name, uri })))
      if (!page.next) break
    }
    await update($, library, () => found)
    await setAccount($, 'in')
  } catch (error) {
    await setAccount($, 'in', `歌單載入失敗：${error instanceof Error ? error.message : '未知錯誤'}`)
  }
}

const readRepeat = async ($: EngineInterface) => {
  if ((await read($, account)).status !== 'in') return
  repeatReadAt = await $.clock.now()
  try {
    const answer = await callApi($, 'GET', '/me/player')
    if (answer === null) return await setAccount($, 'out', EXPIRED)
    // 204: nothing is active, so there is no mode to read.
    if (answer.status !== 200) return
    const { repeat_state: mode, context } = JSON.parse(answer.text) as {
      repeat_state?: unknown
      context?: { uri?: unknown } | null
    }
    const uri = typeof context?.uri === 'string' ? context.uri : ''
    if (uri !== (await read($, playing))) await update($, playing, () => uri)
    const isMode = mode === 'off' || mode === 'context' || mode === 'track'
    if (isMode && mode !== (await read($, repeatMode))) await update($, repeatMode, () => mode)
  } catch {
    // The scripted on or off still shows.
  }
}

// Local files and podcasts have no place in Liked Songs.
const isSong = (uri: string) => /^spotify:track:[A-Za-z0-9]+$/.test(uri)

const readLike = async ($: EngineInterface, uri: string) => {
  if (uri === likeUri || !isSong(uri) || (await read($, account)).status !== 'in') return
  likeUri = uri
  let isLiked: boolean | null = null
  try {
    const answer = await callApi($, 'GET', `/me/library/contains?uris=${encodeURIComponent(uri)}`)
    if (answer === null) return await setAccount($, 'out', EXPIRED)
    if (answer.ok) isLiked = (JSON.parse(answer.text) as unknown[])[0] === true
  } catch {
    // Unknown: the heart shows empty, and a press says why it cannot save.
  }
  if (likeUri === uri) await update($, like, () => ({ uri, isLiked }))
}

const toggleLike = async ($: EngineInterface, uri: string, isLiked: boolean) => {
  if ((await read($, account)).status !== 'in') {
    if (await isSetUp($)) $.ui.toast('請在瀏覽器登入 Spotify，就能按讚')
    return startSignIn($)
  }
  const answer = await callApi($, isLiked ? 'DELETE' : 'PUT', `/me/library?uris=${encodeURIComponent(uri)}`)
  if (answer === null) return setAccount($, 'out', EXPIRED)
  if (answer.status === 403) {
    // Signed in before the mod asked for Liked Songs.
    $.ui.toast('按讚需要新的權限，請在瀏覽器同意一次')
    return startSignIn($)
  }
  if (!answer.ok) {
    $.ui.toast(`沒有按讚成功（Spotify 回應 ${answer.status}）`)
    return
  }
  if (likeUri === uri) await update($, like, () => ({ uri, isLiked: !isLiked }))
}

const saveClientId = async ($: EngineInterface, text: string) => {
  if (!(await setUp($, text))) {
    $.ui.toast('這不是 Client ID：應該是 32 個英文字母和數字')
    return
  }
  await update($, hasClientId, () => true)
  if (!(await isSignedIn($))) return
  await setAccount($, 'in')
  await loadLibrary($)
  await refresh($)
}

const startSignIn = async ($: EngineInterface) => {
  if (!(await isSetUp($))) {
    await update($, isSearchOn, () => false)
    await update($, isDjOn, () => false)
    await update($, isPickerOn, () => true)
    $.ui.toast('請先在「我的歌單」完成 Spotify 設定')
    return
  }
  await setAccount($, 'waiting')
  try {
    await signIn($)
    await setAccount($, 'in')
    await loadLibrary($)
    await readRepeat($)
    await refresh($)
  } catch (error) {
    // Backing out of a second sign-in leaves the first one good.
    const problem = error instanceof Error ? error.message : '登入失敗'
    await setAccount($, (await isSignedIn($)) ? 'in' : 'out', problem)
    $.ui.toast(problem)
  }
}

const endSignIn = async ($: EngineInterface) => {
  await signOut($)
  await update($, library, () => [])
  await setAccount($, 'out')
}

// Playing anything else, here or in Spotify, ends the mix.
const followDj = async ($: EngineInterface, track: Track) => {
  const now = await read($, dj)
  if (now.status !== 'on' || track.name === '' || placeIn(now.songs, track.uri, track.name) !== -1) return
  await update($, dj, () => NO_DJ)
}

const refresh = async ($: EngineInterface) => {
  let next: PlayerView
  try {
    const { exitCode, stdout, stderr } = await $.process.run(
      ['/usr/bin/osascript', '-e', STATUS],
      { timeoutMs: 10_000 },
    )
    next = exitCode === 0 ? parse(stdout) : { kind: 'error', message: explain(stderr) }
    anchor =
      next.kind === 'track'
        ? { ms: Number(stdout.split('\u001f')[7]) || 0, at: await $.clock.now(), isPlaying: next.track.isPlaying }
        : null
  } catch {
    next = { kind: 'error', message: 'Spotify 沒有回應' }
  }

  const current = await read($, view)
  if (JSON.stringify(current) !== JSON.stringify(next)) {
    await update($, view, () => next)
    const wasRepeating = current.kind === 'track' && current.track.isRepeating
    if (next.kind === 'track' && next.track.isRepeating !== wasRepeating) repeatReadAt = 0
  }
  if (next.kind === 'track') {
    const seconds = Math.floor((anchor?.ms ?? 0) / 1000)
    if (seconds !== (await read($, position))) await update($, position, () => seconds)
    void loadCover($, next.track.artUrl)
    void loadLyrics($, next.track)
    void readLike($, next.track.uri)
    await followDj($, next.track)
    await followLine($)
  }
}

const poll = async ($: EngineInterface) => {
  if (isPolling) return
  isPolling = true
  try {
    const panes = await $.ui.panes()
    if (panes.some(pane => pane.id === PANE)) {
      await refresh($)
      if ((await $.clock.now()) - repeatReadAt >= REPEAT_MS) void readRepeat($)
    } else {
      anchor = null
    }
  } finally {
    isPolling = false
  }
}

const act = async ($: EngineInterface, command: string) => {
  const { exitCode, stderr } = await $.process.run(['/usr/bin/osascript', '-e', tellSpotify(command)])
  if (exitCode !== 0) $.ui.toast(explain(stderr))
  await refresh($)
}

const showSearch = async ($: EngineInterface, isOn: boolean) => {
  await update($, isSearchOn, () => isOn)
  if (isOn) await update($, isPickerOn, () => false)
  if (isOn) await update($, isDjOn, () => false)
}

const showDj = async ($: EngineInterface, isOn: boolean) => {
  await update($, isDjOn, () => isOn)
  if (!isOn) return
  await update($, isSearchOn, () => false)
  await update($, isPickerOn, () => false)
  if ((await read($, account)).status === 'in' && (await read($, library)).length === 0) void loadLibrary($)
}

/** Hands Spotify the whole mix at once, so it plays on with the pane closed. */
const playMix = async ($: EngineInterface, songs: readonly DjSong[], ms: number) => {
  // One song on repeat would never reach the next.
  if ((await read($, repeatMode)) === 'track') await callApi($, 'PUT', '/me/player/repeat?state=off')
  await $.process.run(['/usr/bin/osascript', '-e', tellSpotify('set shuffling to false')])
  const answer = await callApi($, 'PUT', '/me/player/play', {
    uris: songs.map(song => song.uri),
    position_ms: Math.max(0, Math.round(ms)),
  })
  if (answer === null) {
    await setAccount($, 'out', EXPIRED)
    throw new Error(EXPIRED)
  }
  if (answer.status === 404) throw new Error('Spotify 找不到播放中的裝置，請先播放一首歌再試')
  if (answer.status === 403) throw new Error('Spotify 不允許這個操作，請確認帳號是 Premium')
  if (!answer.ok) throw new Error(`Spotify 沒有開始播放（回應 ${answer.status}）`)
  repeatReadAt = 0
  await update($, playing, () => '')
}

const readPlaylist = async ($: EngineInterface, uri: string) => {
  const songs: DjSong[] = []
  for (let offset = 0; offset < DJ_READ_MAX; offset += 50) {
    const answer = await callApi($, 'GET', songsPath(uri, offset))
    if (answer === null) {
      await setAccount($, 'out', EXPIRED)
      throw new Error(EXPIRED)
    }
    if (answer.status === 403 || answer.status === 404) {
      throw new Error('讀不到這張歌單的歌曲。Spotify 只開放你自己建立或共同編輯的歌單')
    }
    if (!answer.ok) throw new Error(`歌單載入失敗（Spotify 回應 ${answer.status}）`)
    const page = readSongs(answer.text)
    songs.push(...page.songs)
    if (!page.hasMore) break
  }

  return songs
}

const startDj = async ($: EngineInterface, from: Playlist) => {
  // Backing out, or a second pick, drops what this one was working out.
  djCount += 1
  const mine = djCount
  await update($, dj, () => ({ ...NO_DJ, status: 'loading', from: from.name }) as Dj)
  try {
    const listed = await readPlaylist($, from.uri)
    const heard = await read($, view)
    const ids = [...listed.map(song => songId(song.uri)), heard.kind === 'track' ? songId(heard.track.uri) : '']
    const tempos = await loadTempos($, ids.filter(id => id !== ''))
    if (mine !== djCount) return

    // The song may have changed while that loaded.
    await refresh($)
    const now = await read($, view)
    const start =
      now.kind === 'track' && songId(now.track.uri) !== ''
        ? {
            uri: now.track.uri,
            name: now.track.name,
            by: now.track.artist,
            tempo: tempos.get(songId(now.track.uri)) ?? null,
          }
        : null
    const others = unique(listed, start).map(song => ({ ...song, tempo: tempos.get(songId(song.uri)) ?? null }))
    const mixed = mix(start?.tempo ?? null, others, await read($, djOrder), DJ_MAX - 1)
    if (mixed.length === 0) throw new Error('這張歌單沒有其他查得到 BPM 和調性的歌')

    const songs = start === null ? mixed : [start, ...mixed]
    await playMix($, songs, start === null ? 0 : await playhead($))
    if (mine !== djCount) return
    await update($, dj, () => ({
      status: 'on',
      problem: '',
      from: from.name,
      songs,
      skipped: others.filter(song => song.tempo === null).length,
    }) as Dj)
  } catch (error) {
    if (mine !== djCount) return
    const problem = error instanceof Error ? error.message : 'DJ 模式無法開始'
    await update($, dj, () => ({ ...NO_DJ, problem }))
  }
}

/** Back to choosing a playlist; what plays now plays on. */
const leaveDj = async ($: EngineInterface) => {
  djCount += 1
  await update($, dj, () => NO_DJ)
}

const setDjOrder = async ($: EngineInterface, order: DjOrder) => {
  await update($, djOrder, () => order)
  await $.store.set('djOrder', order)
  await refresh($)
  const [now, held] = [await read($, view), await read($, dj)]
  if (held.status !== 'on' || now.kind !== 'track') return
  const at = placeIn(held.songs, now.track.uri, now.track.name)
  const current = held.songs[at]
  if (current === undefined) return

  const songs = [current, ...mix(current.tempo, held.songs.slice(at + 1), order, DJ_MAX)]
  try {
    await playMix($, songs, await playhead($))
    await update($, dj, () => ({ ...held, songs }))
  } catch (error) {
    $.ui.toast(error instanceof Error ? error.message : '沒有重新排序成功')
  }
}

const runSearch = async ($: EngineInterface, text: string) => {
  const words = text.trim()
  // An answer that a later search or a clear overtook is dropped.
  searchCount += 1
  const mine = searchCount
  if (words === '') return update($, search, () => NO_SEARCH)
  await update($, search, () => ({ words, status: 'loading', hits: [] }) as Search)

  let found: Search = { words, status: 'failed', hits: [] }
  try {
    const answer = await callApi($, 'GET', searchPath(words))
    if (answer === null) await setAccount($, 'out', EXPIRED)
    else if (answer.ok) found = { words, status: 'ready', hits: readHits(answer.text) }
  } catch {
    // Shown as failed, with a way to try again.
  }
  if (mine === searchCount) await update($, search, () => found)
}

const playList = async ($: EngineInterface, uri: string, context = '') => {
  await update($, playing, () => context || uri)
  // The Web API trails the player by a moment: leave the next read to the timer.
  repeatReadAt = await $.clock.now()
  await act($, `play track "${uri}"${context === '' ? '' : ` in context "${context}"`}`)
}

const cycleRepeat = async ($: EngineInterface, now: RepeatMode) => {
  if ((await read($, account)).status !== 'in') {
    return act($, `set repeating to ${now === 'off'}`)
  }
  const mode = now === 'off' ? 'context' : now === 'context' ? 'track' : 'off'
  const answer = await callApi($, 'PUT', `/me/player/repeat?state=${mode}`)
  if (answer === null) return setAccount($, 'out', EXPIRED)
  if (!answer.ok) {
    $.ui.toast(answer.status === 404 ? '先播放一首歌，再切換循環模式' : `Spotify 不接受切換循環（${answer.status}）`)
    return
  }
  repeatReadAt = await $.clock.now()
  await update($, repeatMode, () => mode)
}

const setLyrics = async ($: EngineInterface, isOn: boolean) => {
  await update($, isLyricsOn, () => isOn)
  await $.store.set('isLyricsOn', isOn)
  lyricsKey = ''
  if (isOn) await refresh($)
}

// Every session shares the store, so a change starts from what it holds now.
const changePlaylists = async ($: EngineInterface, change: (list: Playlist[]) => Playlist[]) => {
  const list = change(asPlaylists(await $.store.get('playlists')))
  await $.store.set('playlists', list)
  await update($, playlists, () => list)
}

const togglePin = async ($: EngineInterface, uri: string) => {
  const held = asPins(await $.store.get('pins'))
  const next = held.includes(uri) ? held.filter(one => one !== uri) : [...held, uri]
  await $.store.set('pins', next)
  await update($, pins, () => next)
}

// Another session may have changed them since this one looked.
const loadSaved = async ($: EngineInterface) => {
  const list = asPlaylists(await $.store.get('playlists'))
  const held = asPins(await $.store.get('pins'))
  await update($, playlists, () => list)
  await update($, pins, () => held)
}

const showPicker = async ($: EngineInterface, isOn: boolean) => {
  await loadSaved($)
  await update($, isPickerOn, () => isOn)
  if (isOn) await update($, isSearchOn, () => false)
  if (isOn) await update($, isDjOn, () => false)
  if (isOn && (await read($, account)).status === 'in') void loadLibrary($)
}

const addPlaylist = async ($: EngineInterface, text: string) => {
  const link = readLink(text)
  if (link === null) {
    $.ui.toast('這不是 Spotify 歌單、專輯或歌手的連結')
    return
  }

  let name = link.name
  if (name === '') {
    try {
      const { ok, text: body } = await $.http.fetch(nameUrl(link.url), { timeoutMs: 10_000 })
      const title: unknown = ok ? JSON.parse(body).title : undefined
      if (typeof title === 'string') name = title
    } catch {
      // A private playlist has no public name; it still plays.
    }
  }
  const added = { uri: link.uri, name: name || `未命名歌單 ${link.uri.slice(-4)}` }
  await changePlaylists($, list => [...list.filter(one => one.uri !== added.uri), added])
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'spotify', description: '開啟 Spotify 播放面板' })
    void $.ui.open({ id: PANE, title: TITLE })
    const wasOn = (await $.store.get('isLyricsOn')) === true
    await update($, isLyricsOn, () => wasOn)
    await loadSaved($)
    const order = (await $.store.get('djOrder')) === 'key' ? 'key' : 'bpm'
    await update($, djOrder, () => order)
    // A sign-in under way ended with the code that was waiting for it.
    const isReady = await isSetUp($)
    await update($, hasClientId, () => isReady)
    void isSignedIn($).then(isIn => setAccount($, isIn ? 'in' : 'out'))
    void refresh($)
    $.clock.every(POLL_MS, () => void poll($))
    $.clock.every(LINE_MS, () => void followLine($))

    return next(e)
  })

  on('command.run', { command: 'spotify' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void refresh($)

    return { text: '已開啟 Spotify 面板。' }
  })

  on('ui.message', { element: 'seek' }, async ($, e) => {
    const { value, isThin } = (e.data ?? {}) as { value?: unknown; isThin?: unknown }
    if (typeof value === 'number' && Number.isFinite(value)) {
      await act($, `set player position to ${Math.max(0, Math.round(value))}`)
    }
    const now = await read($, view)

    return now.kind === 'track'
      ? { props: seekProps(await playhead($), now.track.duration, isThin === true) }
      : {}
  })

  on('ui.message', { element: 'lines' }, async ($, e) => {
    const { at } = (e.data ?? {}) as { at?: unknown }
    if (typeof at === 'number' && Number.isFinite(at)) {
      await act($, `set player position to ${Math.max(0, at) / 1000}`)
    }
    const words = await read($, lyrics)

    return words !== null && words.lines.length > 0
      ? { props: linesProps(words.lines, await playhead($)) }
      : {}
  })

  on('ui.message', { element: 'volume' }, async ($, e) => {
    const value = Number((e.data as { value?: unknown } | null)?.value)
    if (Number.isFinite(value)) {
      await act($, `set sound volume to ${Math.min(100, Math.max(0, Math.round(value)))}`)
    }

    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Button, Image, Text } = ui
    // The terminal has no Svg, and Claude Code 2.1.317 (which has no Progress
    // either) refuses a picture or a Box in a Button: a control there is its label.
    const Svg = 'Svg' in ui && 'Progress' in ui ? ui.Svg : null
    const now = await read($, view)
    const art = await read($, cover)
    const isOn = await read($, isLyricsOn)
    const words = await read($, lyrics)
    const saved = await read($, playlists)
    const pinned = await read($, pins)
    const isPicking = await read($, isPickerOn)
    const me = await read($, account)
    const mine = await read($, library)
    const isWhole = await read($, isLibraryWhole)
    const apiRepeat = await read($, repeatMode)
    const isManaging = await read($, isManagerOn)
    const playingUri = await read($, playing)
    const looking = await read($, search)
    const isSearching = await read($, isSearchOn)
    const heard = await read($, like)
    const isRegistered = await read($, hasClientId)
    const isWholeSong = await read($, isLyricsWhole)
    const isMixing = await read($, isDjOn)
    const mixed = await read($, dj)
    const order = await read($, djOrder)
    const Client = 'Client' in ui ? ui.Client : null
    const Input = 'Input' in ui ? ui.Input : null

    // One list: a playlist added by hand that the account also has shows once.
    const control = (key: string, label: string, source: string, command: () => Promise<unknown>) =>
      Svg === null ? (
        <Button key={key} label={label} onPress={command} />
      ) : (
        // A size of its own, or a long name beside it squeezes the icon.
        <Box flexShrink={0}>
          <Button key={key} label={label} plain onPress={command}>
            <Svg source={source} alt={label} width={sizeOf(source)} height={sizeOf(source)} />
          </Button>
        </Box>
      )

    const listed = pinnedFirst(
      [...mine, ...saved.filter(one => !mine.some(other => other.uri === one.uri))],
      pinned,
    )
    // Every pinned playlist shows, however many there are.
    const glance = Math.max(LIBRARY_GLANCE, listed.filter(one => pinned.includes(one.uri)).length)
    const shown = isWhole ? listed : listed.slice(0, glance)
    const rowWidth = Math.max(10, e.props.bodyColumns - 2)

    const row = (one: Playlist) => {
      const isCurrent = one.uri === playingUri
      const name = (
        <Text
          wrap="truncate-end"
          weight={isCurrent ? 'semibold' : 'regular'}
          {...(isCurrent ? { color: GREEN } : {})}
          hover={{ color: GREEN }}
        >
          {one.name || ' '}
        </Text>
      )

      return (
        <Box key={`row-${one.uri}`}>
          <Button key={`play-${one.uri}`} label={one.name || ' '} plain onPress={() => playList($, one.uri)}>
            {Svg === null ? name : <Box width={rowWidth}>{name}</Box>}
          </Button>
        </Box>
      )
    }

    const hitRow = (hit: SearchHit) => (
      <Box key={`hit-row-${hit.uri}`}>
        <Button
          key={`hit-${hit.uri}`}
          label={hit.by === '' ? hit.name : `${hit.name}・${hit.by}`}
          plain
          onPress={() => playList($, hit.uri, hit.context)}
        >
          {Svg === null ? (
            <Text wrap="truncate-end">{hit.by === '' ? hit.name : `${hit.name}・${hit.by}`}</Text>
          ) : (
            <Box flexDirection="column" width={rowWidth}>
              <Text wrap="truncate-end" hover={{ color: GREEN }}>{hit.name || ' '}</Text>
              {hit.by !== '' && <Text size="footnote" dimColor wrap="truncate-end">{hit.by}</Text>}
            </Box>
          )}
        </Button>
      </Box>
    )

    const group = (title: string, kind: SearchHit['kind']) => {
      const some = looking.hits.filter(hit => hit.kind === kind)

      return some.length === 0 ? null : (
        <Box flexDirection="column" gap="sm">
          <Text size="footnote" dimColor>{title}</Text>
          {some.map(hitRow)}
        </Box>
      )
    }

    const searchField = Input !== null && (
      <Input
        key="search"
        placeholder="搜尋歌曲、專輯或歌單"
        value={looking.words}
        submitLabel="搜尋"
        onSubmit={text => void runSearch($, text)}
      />
    )

    const results = (
      <Box flexDirection="column" gap="md">
        <Box justifyContent="space-between" alignItems="center">
          <Text size="footnote" dimColor>{`「${looking.words}」的結果`}</Text>
          <Button key="clear-search" label="清除" plain dimColor onPress={() => runSearch($, '')} />
        </Box>
        {looking.status === 'loading' && <Text dimColor>正在搜尋…</Text>}
        {looking.status === 'failed' && (
          <Box>
            <Button key="retry-search" label="搜尋失敗，重試" onPress={() => void runSearch($, looking.words)} />
          </Box>
        )}
        {looking.status === 'ready' && looking.hits.length === 0 && <Text dimColor>找不到符合的結果。</Text>}
        {group('歌曲', 'track')}
        {group('專輯', 'album')}
        {group('歌單', 'playlist')}
      </Box>
    )

    const manager = (
      <Box flexDirection="column" gap="sm">
        {Input !== null && (
          <Input
            key={`add-${saved.length}`}
            placeholder="貼上歌單或專輯連結"
            submitLabel="加入"
            onSubmit={text => void addPlaylist($, text)}
          />
        )}
        {listed.map(one => (
          <Box key={`saved-${one.uri}`} justifyContent="space-between" alignItems="center" gap="sm">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">{one.name}</Text>
            </Box>
            {saved.some(other => other.uri === one.uri) &&
              control(`remove-${one.uri}`, '移除', TRASH, () =>
                changePlaylists($, list => list.filter(other => other.uri !== one.uri)),
              )}
            {control(
              `pin-${one.uri}`,
              pinned.includes(one.uri) ? '取消釘選' : '釘選',
              pin(pinned.includes(one.uri)),
              () => togglePin($, one.uri),
            )}
          </Box>
        ))}
        {me.status === 'in' && (
          <Box>
            <Button key="sign-out" label="登出 Spotify" plain dimColor onPress={() => endSignIn($)} />
          </Box>
        )}
      </Box>
    )

    const signInPart =
      !isRegistered ? (
        <Box flexDirection="column" gap="sm">
          <Text>登入後可以列出歌單、搜尋和按讚。先建立你自己的 Spotify 應用程式（需要 Premium）：</Text>
          <Text size="footnote" dimColor>1. 在 Spotify 開發者網站按 Create app</Text>
          <Text size="footnote" dimColor>{`2. Redirect URI 填 ${REDIRECT}`}</Text>
          <Text size="footnote" dimColor>3. 儲存後，把 Client ID 貼到下面（不要貼 Client Secret）</Text>
          <Box gap="sm" flexWrap="wrap">
            <Button
              key="open-dashboard"
              label="開啟開發者網站"
              onPress={() => $.process.run(['/usr/bin/open', 'https://developer.spotify.com/dashboard/create'])}
            />
            <Button
              key="copy-redirect"
              label="複製 Redirect URI"
              onPress={press => $.ui.copy({ text: REDIRECT, surface: press.surface })}
            />
          </Box>
          {Input !== null && (
            <Input
              key="client-id"
              placeholder="貼上 Client ID"
              submitLabel="儲存"
              onSubmit={text => void saveClientId($, text)}
            />
          )}
        </Box>
      ) : me.status === 'waiting' ? (
        <Text dimColor>請在瀏覽器完成登入…</Text>
      ) : (
        <Box>
          <Button key="sign-in" label="登入 Spotify" variant="primary" onPress={() => void startSignIn($)} />
        </Box>
      )

    const picker = (
      <Box flexDirection="column" gap="md">
        <Box justifyContent="space-between" alignItems="center">
          <Text weight="semibold">我的歌單</Text>
          <Button
            key="manage"
            label={isManaging ? '完成' : '管理'}
            plain
            dimColor
            onPress={() => update($, isManagerOn, () => !isManaging)}
          />
        </Box>
        {me.problem !== '' && <Text size="footnote" color="error">{me.problem}</Text>}
        {isManaging ? (
          manager
        ) : (
          <Box flexDirection="column" gap="sm">
            {me.status !== 'in' && signInPart}
            {shown.map(row)}
            {listed.length > glance && (
              <Box>
                <Button
                  key="whole"
                  label={isWhole ? '收合' : `顯示全部 ${listed.length} 個`}
                  plain
                  dimColor
                  onPress={() => update($, isLibraryWhole, () => !isWhole)}
                />
              </Box>
            )}
          </Box>
        )}
      </Box>
    )

    const searchPart = (
      <Box flexDirection="column" gap="md">
        {me.status === 'in' ? searchField : signInPart}
        {me.status === 'in' && looking.status !== 'none' && results}
      </Box>
    )

    const mixable = listed.filter(one => one.uri.startsWith('spotify:playlist:'))
    const mixGlance = isWhole ? mixable : mixable.slice(0, glance)
    const at = now.kind === 'track' ? placeIn(mixed.songs, now.track.uri, now.track.name) : -1

    const orderButton = (value: DjOrder, label: string) => (
      <Button
        key={`dj-by-${value}`}
        label={order === value ? `✓ ${label}` : label}
        onPress={() => (order === value ? undefined : setDjOrder($, value))}
      />
    )

    const djPart = (
      <Box flexDirection="column" gap="md">
        <Box justifyContent="space-between" alignItems="center">
          <Text weight="semibold">DJ 模式</Text>
          {mixed.status !== 'off' && (
            <Button
              key="dj-leave"
              label={mixed.status === 'on' ? '換歌單' : '取消'}
              plain
              dimColor
              onPress={() => leaveDj($)}
            />
          )}
        </Box>
        {me.status !== 'in' ? (
          signInPart
        ) : (
          <Box flexDirection="column" gap="md">
            {mixed.status !== 'loading' && (
              <Box gap="sm" flexWrap="wrap">
                {orderButton('bpm', 'BPM 優先')}
                {orderButton('key', '調性優先')}
              </Box>
            )}
            {mixed.problem !== '' && <Text size="footnote" color="error">{mixed.problem}</Text>}
            {mixed.status === 'loading' && <Text dimColor>{`正在分析「${mixed.from}」…`}</Text>}
            {mixed.status === 'off' && (
              <Box flexDirection="column" gap="sm">
                <Text size="footnote" dimColor>
                  選一張歌單，從現在這首開始，把 BPM 和調性相近的歌接在一起播。
                </Text>
                {mixable.length === 0 && <Text dimColor>還沒有歌單。</Text>}
                {mixGlance.map(one => (
                  <Box key={`dj-row-${one.uri}`}>
                    <Button key={`dj-${one.uri}`} label={one.name || ' '} plain onPress={() => void startDj($, one)}>
                      {Svg === null ? (
                        <Text wrap="truncate-end">{one.name || ' '}</Text>
                      ) : (
                        <Box width={rowWidth}>
                          <Text wrap="truncate-end" hover={{ color: GREEN }}>{one.name || ' '}</Text>
                        </Box>
                      )}
                    </Button>
                  </Box>
                ))}
                {mixable.length > glance && (
                  <Box>
                    <Button
                      key="dj-whole"
                      label={isWhole ? '收合' : `顯示全部 ${mixable.length} 個`}
                      plain
                      dimColor
                      onPress={() => update($, isLibraryWhole, () => !isWhole)}
                    />
                  </Box>
                )}
              </Box>
            )}
            {mixed.status === 'on' && (
              <Box flexDirection="column" gap="sm">
                <Text size="footnote" dimColor>
                  {`「${mixed.from}」${mixed.skipped > 0 ? `・略過 ${mixed.skipped} 首沒有資料的歌` : ''}`}
                </Text>
                {mixed.songs[at] !== undefined && (
                  <Text color={GREEN}>
                    {`現在：${mixed.songs[at].tempo === null ? '這首沒有資料' : tempoLabel(mixed.songs[at].tempo)}`}
                  </Text>
                )}
                <Text size="footnote" dimColor>
                  {at + 1 < mixed.songs.length ? `接下來（還有 ${mixed.songs.length - at - 1} 首）` : '這是最後一首'}
                </Text>
                {mixed.songs.slice(at + 1, at + 1 + DJ_GLANCE).map(song => (
                  <Box key={`dj-song-${song.uri}`} flexDirection="column">
                    <Text wrap="truncate-end">{song.name || ' '}</Text>
                    {song.tempo !== null && <Text size="footnote" dimColor tabular>{tempoLabel(song.tempo)}</Text>}
                  </Box>
                ))}
              </Box>
            )}
          </Box>
        )}
      </Box>
    )

    if (now.kind === 'loading') return <Text dimColor>正在連線 Spotify…</Text>

    if (now.kind === 'error') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text>{now.message}</Text>
          <Button key="retry" label="重試" onPress={() => refresh($)} />
        </Box>
      )
    }

    if (now.kind === 'closed') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text dimColor>Spotify 沒有開啟。</Text>
          <Button
            key="launch"
            label="開啟 Spotify"
            variant="primary"
            onPress={() => $.process.run(['/usr/bin/open', '-g', '-a', 'Spotify'])}
          />
        </Box>
      )
    }

    if (now.kind === 'idle') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text dimColor>目前沒有播放中的歌曲。</Text>
          <Button key="play" label="播放" variant="primary" onPress={() => act($, 'play')} />
          {me.status === 'in' && searchPart}
          {picker}
        </Box>
      )
    }

    const { track } = now
    const song = words !== null && words.key === trackKey(track) ? words : null
    const plain = song === null ? [] : song.plain.trim().split('\n')
    const isLiked = heard.uri === track.uri && heard.isLiked === true
    const repeating: RepeatMode =
      me.status === 'in' && apiRepeat !== null ? apiRepeat : track.isRepeating ? 'context' : 'off'
    const ms = await playhead($)
    const isSelfDrawn = Client !== null && Svg !== null && e.props.placement !== 'widget'
    const line = isSelfDrawn ? -1 : await read($, activeLine)
    const seconds = Client === null ? await read($, position) : 0
    const first = Math.max(0, line - LINES_BEFORE)
    // Spotify reports a set volume one lower, so step between whole tens.
    const volumeBy = (step: number) =>
      Math.min(100, Math.max(0, Math.round((track.volume + step) / 10) * 10))

    const percent = (value: number, max: number) =>
      `${Math.min(100, Math.max(0, Math.round((value / Math.max(1, max)) * 100)))}%`

    const slider = (value: number): SliderProps => ({
      value,
      max: 100,
      color: 'inactive',
      hasTimes: false,
      isThin: Svg !== null,
    })

    const bar = (value: number, max: number, color: string) => (
      <Box width="100%" height={Svg === null ? 1 : 0.3} backgroundColor="promptBorder">
        <Box width={percent(value, max)} height="100%" backgroundColor={color} />
      </Box>
    )

    const sizedCover = (columns: number) =>
      art !== null && art.url === track.artUrl ? (
        <Image source={{ png: art.png }} columns={columns} rows={columns / 2} alt=" " />
      ) : null

    // The minimized pane may not take clicks, so it only shows.
    if (e.props.placement === 'widget') {
      const sung = isOn && song !== null ? song.lines[line]?.words : undefined

      return (
        <Box gap="sm" alignItems="center">
          {sizedCover(6)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{track.name}</Text>
            <Text size="footnote" dimColor wrap="truncate-end">{sung || track.artist}</Text>
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="lg">
        <Box gap="md" alignItems="center">
          {sizedCover(12)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text size="heading" weight="semibold" wrap="truncate-end">{track.name}</Text>
            <Text wrap="truncate-end">{track.artist}</Text>
            <Text size="footnote" dimColor wrap="truncate-end">{track.album}</Text>
          </Box>
          {isSong(track.uri) &&
            control('like', isLiked ? '取消按讚' : '按讚', heart(isLiked), () => toggleLike($, track.uri, isLiked))}
        </Box>

        <Box flexDirection="column" gap="xs">
          {Client !== null ? (
            <Client
              key="seek"
              module="./slider.tsx"
              width="100%"
              height={2}
              props={seekProps(ms, track.duration, Svg !== null)}
            />
          ) : (
            <Box flexDirection="column" gap="xs">
              {bar(seconds, track.duration, GREEN)}
              <Box justifyContent="space-between">
                <Text size="caption" dimColor tabular>{clock(seconds)}</Text>
                <Text size="caption" dimColor tabular>{clock(track.duration)}</Text>
              </Box>
            </Box>
          )}
        </Box>

        {/* A set height: each redraw loads the play button's picture anew, and a
            row that shrinks meanwhile moves the scroll position, which redraws. */}
        <Box
          justifyContent="center"
          alignItems="center"
          gap="lg"
          flexShrink={0}
          {...(Svg === null ? {} : { height: TRANSPORT_ROWS })}
        >
          {control('shuffle', track.isShuffling ? '隨機：開' : '隨機：關', shuffle(track.isShuffling), () =>
            act($, `set shuffling to ${!track.isShuffling}`),
          )}
          {control('previous', '上一首', PREVIOUS, () => act($, 'previous track'))}
          {control('toggle', track.isPlaying ? '暫停' : '播放', track.isPlaying ? PAUSE : PLAY, () =>
            act($, 'playpause'),
          )}
          {control('next', '下一首', NEXT, () => act($, 'next track'))}
          {control(
            'repeat',
            { off: '循環：關', context: '循環：開', track: '循環：單曲' }[repeating],
            repeating === 'track' ? REPEAT_ONE : repeat(repeating === 'context'),
            () => cycleRepeat($, repeating),
          )}
        </Box>

        <Box alignItems="center" gap="xl">
          <Box alignItems="center" gap="sm" flexGrow={1} flexShrink={1} minWidth={0}>
            {control('quieter', '音量 −', QUIETER, () => act($, `set sound volume to ${volumeBy(-10)}`))}
            {Client !== null ? (
              <Client
                key="volume"
                module="./slider.tsx"
                flexGrow={1}
                height={1}
                props={slider(track.volume)}
              />
            ) : (
              <Box flexGrow={1} flexShrink={1}>{bar(track.volume, 100, 'inactive')}</Box>
            )}
            {control('louder', '音量 +', LOUDER, () => act($, `set sound volume to ${volumeBy(10)}`))}
          </Box>
          <Box alignItems="center" gap="md" flexShrink={0}>
            {control('lyrics', isOn ? '隱藏歌詞' : '顯示歌詞', microphone(isOn), () => setLyrics($, !isOn))}
            {control('dj', isMixing ? '收起 DJ' : 'DJ 模式', record(isMixing || mixed.status === 'on'), () => showDj($, !isMixing))}
            {control('search-toggle', isSearching ? '收起搜尋' : '搜尋', magnifier(isSearching), () => showSearch($, !isSearching))}
            {control('picker', isPicking ? '隱藏歌單' : '選歌單', playlist(isPicking), () => showPicker($, !isPicking))}
          </Box>
        </Box>

        {isOn && (
          <Box flexDirection="column" gap="sm">
            {song === null || song.status === 'loading' ? (
              <Text dimColor>正在找歌詞…</Text>
            ) : song.status === 'missing' ? (
              <Text dimColor>找不到這首歌的歌詞。</Text>
            ) : song.status === 'instrumental' ? (
              <Text dimColor>純音樂，沒有歌詞。</Text>
            ) : song.status === 'failed' ? (
              <Button key="retry-lyrics" label="歌詞載入失敗，重試" onPress={() => setLyrics($, true)} />
            ) : song.lines.length > 0 && Client !== null && Svg !== null ? (
              <Client key="lines" module="./lines.tsx" width="100%" height={LINES_HEIGHT} props={linesProps(song.lines, ms)} />
            ) : song.lines.length > 0 ? (
              song.lines.slice(first, first + LINES_BEFORE + 1 + LINES_AFTER).map((row, i) => {
                const isSung = first + i === line
                const text = (
                  <Text
                    size={isSung ? 'heading' : 'body'}
                    weight={isSung ? 'semibold' : 'regular'}
                    dimColor={!isSung}
                  >
                    {row.words || '♪'}
                  </Text>
                )

                return (
                  <Button
                    key={`line-${first + i}`}
                    label={row.words || '♪'}
                    plain
                    onPress={() => act($, `set player position to ${row.at / 1000}`)}
                  >
                    {Svg === null ? text : <Box>{text}</Box>}
                  </Button>
                )
              })
            ) : (
              <Box flexDirection="column" gap="xs">
                {plain.slice(0, isWholeSong ? plain.length : PLAIN_GLANCE).map(row => (
                  <Text>{row || ' '}</Text>
                ))}
                {plain.length > PLAIN_GLANCE && (
                  <Box>
                    <Button
                      key="whole-lyrics"
                      label={isWholeSong ? '收合' : '顯示全部'}
                      plain
                      dimColor
                      onPress={() => update($, isLyricsWhole, () => !isWholeSong)}
                    />
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )}

        {isMixing && djPart}
        {isSearching && searchPart}
        {isPicking && picker}
      </Box>
    )
  })
}
