import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Account, Cover, Like, PlayerView, Playlist, RepeatMode, Search, SearchHit, SliderProps } from '../types'
import { agree, callApi, hasAgreed, isSetUp, isSignedIn, REDIRECT, setUp, signIn, signOut } from './auth'
import { likeIcon, LOGO, LOGO_HEIGHT, LOGO_WIDTH } from './brand'
import { ACCENT, INK, LOUDER, magnifier, NEXT, PAUSE, pin, PLAY, playlist, PREVIOUS, QUIETER, repeat, REPEAT_ONE, shuffle, sizeOf, TRASH } from './icons'
import { asPins, asPlaylists, nameUrl, pinnedFirst, readLink } from './playlists'
import { readHits, searchPath } from './search'

const PANE = 'sidetrack'
const TITLE = 'Sidetrack'
const DOCS = 'https://github.com/tim32503/sidetrack/blob/main'
const COVER_COLUMNS = 12
const POLL_MS = 2000
const REPEAT_MS = 30_000
const LIBRARY_GLANCE = 6
const LIBRARY_MAX = 500
// Everything the mod keeps between sessions, but for the sign-in itself.
const STORED = ['agreedTo', 'clientId', 'playlists', 'pins'] as const
// The play button is 40 pixels, two rows of the desktop's 20.
const TRANSPORT_ROWS = 2

const view = atom(
  { plugin: 'sidetrack', key: 'view' } as const,
  { kind: 'loading' } as PlayerView,
  { shape: 'view-4' },
)
const cover = atom(
  { plugin: 'sidetrack', key: 'cover' } as const,
  null as Cover,
  { shape: 'cover-1' },
)
// Read while drawing only where nothing draws itself: a pane redrawn on a timer
// puts the focus back on the last button pressed, and scrolls up to it.
const position = atom({ plugin: 'sidetrack', key: 'position' } as const, 0)
const playlists = atom({ plugin: 'sidetrack', key: 'playlists' } as const, [] as Playlist[])
const pins = atom({ plugin: 'sidetrack', key: 'pins' } as const, [] as string[])
const isPickerOn = atom({ plugin: 'sidetrack', key: 'isPickerOn' } as const, false)
const account = atom({ plugin: 'sidetrack', key: 'account' } as const, { status: 'out', problem: '' } as Account)
const hasClientId = atom({ plugin: 'sidetrack', key: 'hasClientId' } as const, true)
const isAgreed = atom({ plugin: 'sidetrack', key: 'isAgreed' } as const, true)
const isErasing = atom({ plugin: 'sidetrack', key: 'isErasing' } as const, false)
const library = atom({ plugin: 'sidetrack', key: 'library' } as const, [] as Playlist[])
const isLibraryWhole = atom({ plugin: 'sidetrack', key: 'isLibraryWhole' } as const, false)
const isManagerOn = atom({ plugin: 'sidetrack', key: 'isManagerOn' } as const, false)
const playing = atom({ plugin: 'sidetrack', key: 'playing' } as const, '')
const NO_SEARCH: Search = { words: '', status: 'none', hits: [] }
const search = atom({ plugin: 'sidetrack', key: 'search' } as const, NO_SEARCH)
const isSearchOn = atom({ plugin: 'sidetrack', key: 'isSearchOn' } as const, false)
const like = atom({ plugin: 'sidetrack', key: 'like' } as const, { uri: '', isLiked: null } as Like)
// Spotify's scripting knows on and off alone; the mode comes from the Web API.
const repeatMode = atom({ plugin: 'sidetrack', key: 'repeatMode' } as const, null as RepeatMode | null)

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

// Where playback was at the last poll; the time shown is worked out from it
// between polls.
let anchor: { ms: number; at: number; isPlaying: boolean } | null = null
let repeatReadAt = 0
let searchCount = 0
let likeUri = ''
// Counts erasures: a playlist answer from before one is dropped.
let erasures = 0
// Spotify's names for the pasted links, in memory alone.
const names = new Map<string, string>()

/** Where the song is now, in milliseconds, reckoned from the last poll. */
const playhead = async ($: EngineInterface) =>
  anchor === null ? 0 : anchor.ms + (anchor.isPlaying ? (await $.clock.now()) - anchor.at : 0)

const seekProps = (ms: number, seconds: number, isThin: boolean): SliderProps => ({
  value: Math.min(seconds, Math.floor(ms / 1000)),
  max: seconds,
  color: ACCENT,
  hasTimes: true,
  isThin,
})

const setAccount = async ($: EngineInterface, status: Account['status'], problem = '') => {
  await update($, account, () => ({ status, problem }))
  if (status !== 'in') {
    await update($, repeatMode, () => null)
    await update($, like, () => ({ uri: '', isLiked: null }))
    likeUri = ''
  }
  if (status === 'out') await update($, library, () => [])
}

const EXPIRED = '登入已過期，請重新登入'

const loadLibrary = async ($: EngineInterface) => {
  const before = erasures
  try {
    const found: Playlist[] = []
    for (let offset = 0; offset < LIBRARY_MAX; offset += 50) {
      const answer = await callApi($, 'GET', `/me/playlists?limit=50&offset=${offset}`)
      if (before !== erasures) return
      if (answer === null) return await setAccount($, 'out', EXPIRED)
      if (!answer.ok) throw new Error(`Spotify 回應 ${answer.status}`)
      const page = JSON.parse(answer.text) as { items?: unknown; next?: string | null }
      found.push(...asPlaylists(page.items).map(({ name, uri }) => ({ name, uri })))
      if (!page.next) break
    }
    await update($, library, () => found)
    await setAccount($, 'in')
  } catch (error) {
    if (before !== erasures) return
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
    // Unknown: the "+" shows, and a press says why it cannot save.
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
  $.ui.toast(isLiked ? '已從「按讚的歌曲」移除' : '已加入「按讚的歌曲」')
}

const saveClientId = async ($: EngineInterface, text: string) => {
  if (!(await setUp($, text))) {
    $.ui.toast('這不是 Client ID：應該是 32 個英文字母和數字')
    return
  }
  await resume($)
}

/** Goes on with a sign-in the keychain still holds, once nothing is missing. */
const resume = async ($: EngineInterface) => {
  if (!(await loadSetup($)) || !(await isSignedIn($))) return
  await setAccount($, 'in')
  await loadLibrary($)
  await refresh($)
}

const loadSetup = async ($: EngineInterface) => {
  const isReady = await isSetUp($)
  const isFine = await hasAgreed($)
  await update($, hasClientId, () => isReady)
  await update($, isAgreed, () => isFine)

  return isReady && isFine
}

const giveConsent = async ($: EngineInterface) => {
  await agree($)
  await resume($)
}

const startSignIn = async ($: EngineInterface) => {
  if (!(await loadSetup($))) {
    await update($, isSearchOn, () => false)
    await update($, isPickerOn, () => true)
    $.ui.toast('請先在「我的歌單」完成 Spotify 設定')
    return
  }
  await setAccount($, 'waiting')
  try {
    await signIn($)
    if (!(await isSignedIn($))) return await setAccount($, 'out')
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

/** Signs out and deletes all the mod keeps on this machine. */
const eraseAll = async ($: EngineInterface) => {
  erasures += 1
  searchCount += 1
  await update($, isErasing, () => false)
  let isClean = true
  const attempt = async (step: () => Promise<unknown>) => {
    try {
      await step()
    } catch {
      isClean = false
    }
  }
  // The agreement goes first and the keychain last: see writeTokens.
  for (const key of STORED) await attempt(() => $.store.delete(key))
  await attempt(() => signOut($))
  // Again, for a sign-in that ended while the store was emptied.
  erasures += 1
  $.ui.toast(isClean ? '已登出，並刪除這台電腦上的資料' : '資料沒有刪乾淨，請再試一次')
  names.clear()
  await update($, search, () => NO_SEARCH)
  await loadSaved($)
  await loadSetup($)
  await setAccount($, (await isSignedIn($)) ? 'in' : 'out')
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
    void readLike($, next.track.uri)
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

// Every session shares the store, so a change starts from what it holds now.
// Stored are the links and the person's own words for them, not Spotify's names.
const changePlaylists = async ($: EngineInterface, change: (list: Playlist[]) => Playlist[]) => {
  const list = change(asPlaylists(await $.store.get('playlists')))
  await $.store.set('playlists', list)
  await update($, playlists, () => list.map(named))
}

const named = ({ uri, name }: Playlist): Playlist => ({
  uri,
  name: name || names.get(uri) || `未命名歌單 ${uri.slice(-4)}`,
})

const loadNames = async ($: EngineInterface) => {
  const before = erasures
  const nameless = asPlaylists(await $.store.get('playlists')).filter(one => one.name === '' && !names.has(one.uri))
  await Promise.all(
    nameless.map(async ({ uri }) => {
      try {
        const { ok, text } = await $.http.fetch(nameUrl(uri), { timeoutMs: 10_000 })
        const title: unknown = ok ? JSON.parse(text).title : undefined
        if (typeof title === 'string' && title !== '' && before === erasures) names.set(uri, title)
      } catch {
        // A private playlist has no public name; it still plays.
      }
    }),
  )
  if (nameless.length > 0) await loadSaved($)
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
  await update($, playlists, () => list.map(named))
  await update($, pins, () => held)
}

const showPicker = async ($: EngineInterface, isOn: boolean) => {
  await loadSaved($)
  await update($, isPickerOn, () => isOn)
  await update($, isErasing, () => false)
  if (isOn) await update($, isSearchOn, () => false)
  if (isOn) void loadNames($)
  if (isOn && (await read($, account)).status === 'in') void loadLibrary($)
}

const addPlaylist = async ($: EngineInterface, text: string) => {
  const link = readLink(text)
  if (link === null) {
    $.ui.toast('這不是 Spotify 歌單、專輯或歌手的連結')
    return
  }

  await changePlaylists($, list => [...list.filter(one => one.uri !== link.uri), link])
  await loadNames($)
}

const openPage = ($: EngineInterface, url: string) => $.process.run(['/usr/bin/open', url])

/** Shows a song in the Spotify app, or the app alone. */
const openInSpotify = async ($: EngineInterface, uri = '') => {
  const target = uri.startsWith('spotify:') ? [uri] : ['-a', 'Spotify']
  const { exitCode } = await $.process.run(['/usr/bin/open', ...target])
  if (exitCode !== 0) $.ui.toast('無法開啟 Spotify')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'sidetrack', description: '開啟 Sidetrack 播放面板（for Spotify）' })
    void $.ui.open({ id: PANE, title: TITLE })
    await loadSaved($)
    void loadNames($)
    // A sign-in under way ended with the code that was waiting for it.
    await loadSetup($)
    void isSignedIn($).then(isIn => setAccount($, isIn ? 'in' : 'out'))
    void refresh($)
    $.clock.every(POLL_MS, () => void poll($))

    return next(e)
  })

  on('command.run', { command: 'sidetrack' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void refresh($)

    return { text: '已開啟 Sidetrack 面板。' }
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
    const hasConsent = await read($, isAgreed)
    const isAsking = await read($, isErasing)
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

    // The terminal lists Svg too, but draws nothing for it: name the source there.
    const Mark = e.surface === 'terminal' ? null : Svg
    const logo = (uri = '') => (
      <Box>
        {Mark === null ? (
          <Button key="open-spotify" label="在 Spotify 開啟" onPress={() => openInSpotify($, uri)} />
        ) : (
          <Button key="open-spotify" label="在 Spotify 開啟" plain onPress={() => openInSpotify($, uri)}>
            <Mark source={LOGO} alt="Spotify" width={LOGO_WIDTH} height={LOGO_HEIGHT} />
          </Button>
        )}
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
          {...(isCurrent ? { color: ACCENT } : {})}
          hover={{ color: ACCENT }}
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
              <Text wrap="truncate-end" hover={{ color: ACCENT }}>{hit.name || ' '}</Text>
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
        {isAsking ? (
          <Box flexDirection="column" gap="sm">
            <Text size="footnote">會刪除登入資料、Client ID、貼上的歌單連結和釘選，無法復原。Spotify 裡的歌單不受影響。</Text>
            <Box gap="sm" flexWrap="wrap">
              <Button key="erase-confirm" label="確定刪除" onPress={() => eraseAll($)} />
              <Button key="erase-cancel" label="取消" plain dimColor onPress={() => update($, isErasing, () => false)} />
            </Box>
          </Box>
        ) : (
          <Box>
            <Button
              key="erase"
              label={me.status === 'in' ? '登出並刪除資料' : '刪除這台電腦上的資料'}
              plain
              dimColor
              onPress={() => update($, isErasing, () => true)}
            />
          </Box>
        )}
      </Box>
    )

    const signInPart =
      !hasConsent ? (
        <Box flexDirection="column" gap="sm">
          <Text>登入後可以列出歌單、搜尋和按讚。登入前，請先閱讀使用者協議和隱私權政策。</Text>
          <Box gap="sm" flexWrap="wrap">
            <Button key="terms" label="使用者協議" onPress={() => openPage($, `${DOCS}/TERMS.md`)} />
            <Button key="privacy" label="隱私權政策" onPress={() => openPage($, `${DOCS}/PRIVACY.md`)} />
          </Box>
          <Box>
            <Button key="agree" label="我已閱讀並同意" variant="primary" onPress={() => giveConsent($)} />
          </Box>
        </Box>
      ) : !isRegistered ? (
        <Box flexDirection="column" gap="sm">
          <Text>先建立你自己的 Spotify 應用程式（需要 Premium）：</Text>
          <Text size="footnote" dimColor>1. 在 Spotify 開發者網站按 Create app，名稱不要含 Spotify</Text>
          <Text size="footnote" dimColor>{`2. Redirect URI 填 ${REDIRECT}`}</Text>
          <Text size="footnote" dimColor>3. 儲存後，把 Client ID 貼到下面（不要貼 Client Secret）</Text>
          <Box gap="sm" flexWrap="wrap">
            <Button
              key="open-dashboard"
              label="開啟開發者網站"
              onPress={() => openPage($, 'https://developer.spotify.com/dashboard/create')}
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
          {logo()}
          {me.status === 'in' && searchPart}
          {picker}
        </Box>
      )
    }

    const { track } = now
    const isLiked = heard.uri === track.uri && heard.isLiked === true
    const repeating: RepeatMode =
      me.status === 'in' && apiRepeat !== null ? apiRepeat : track.isRepeating ? 'context' : 'off'
    const ms = await playhead($)
    const seconds = Client === null ? await read($, position) : 0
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
      return (
        <Box gap="sm" alignItems="center">
          {sizedCover(6)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{track.name}</Text>
            <Text size="footnote" dimColor wrap="truncate-end">{track.artist}</Text>
          </Box>
          {Mark === null ? (
            <Text size="footnote" dimColor>Spotify</Text>
          ) : (
            <Box flexShrink={0}>
              <Mark source={LOGO} alt="Spotify" width={LOGO_WIDTH} height={LOGO_HEIGHT} />
            </Box>
          )}
        </Box>
      )
    }

    const picture = sizedCover(COVER_COLUMNS)
    // Beside the cover and the like button, with the gaps between them.
    const titleWidth = Math.max(8, rowWidth - 5 - (picture === null ? 0 : COVER_COLUMNS + 2))
    const title = <Text size="heading" weight="semibold" wrap={Svg === null ? 'truncate-end' : 'wrap'}>{track.name}</Text>

    return (
      <Box flexDirection="column" gap="lg">
        <Box gap="md" alignItems="center">
          {Svg === null || picture === null ? (
            picture
          ) : (
            <Box flexShrink={0}>
              <Button key="open-cover" label="在 Spotify 開啟這首歌" plain onPress={() => openInSpotify($, track.uri)}>
                {picture}
              </Button>
            </Box>
          )}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {Svg === null ? (
              title
            ) : (
              <Button key="open-title" label={track.name || ' '} plain onPress={() => openInSpotify($, track.uri)}>
                <Box width={titleWidth}>{title}</Box>
              </Button>
            )}
            <Text wrap="truncate-end">{track.artist}</Text>
            <Text size="footnote" dimColor wrap="truncate-end">{track.album}</Text>
          </Box>
          {isSong(track.uri) &&
            control('like', isLiked ? '取消按讚' : '按讚', likeIcon(isLiked, INK), () => toggleLike($, track.uri, isLiked))}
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
              {bar(seconds, track.duration, ACCENT)}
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
            {control('search-toggle', isSearching ? '收起搜尋' : '搜尋', magnifier(isSearching), () => showSearch($, !isSearching))}
            {control('picker', isPicking ? '隱藏歌單' : '選歌單', playlist(isPicking), () => showPicker($, !isPicking))}
          </Box>
        </Box>

        {logo(track.uri)}
        {isSearching && searchPart}
        {isPicking && picker}
      </Box>
    )
  })
}
