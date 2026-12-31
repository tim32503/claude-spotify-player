import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { LinesProps, LyricLine, Lyrics, PlayerView, Track } from '../types'
import { exactUrl, lineAt, pick, searchUrl, trackKey } from './lyrics'

// This mod reads and steers the player by AppleScript alone. Keep it off the
// Spotify Web API: that is why it is apart from the player mod.
const PANE = 'lyrics'
const TITLE = '歌詞'
const POLL_MS = 2000
const LINE_MS = 300
const LINES_BEFORE = 2
const LINES_AFTER = 5
const PLAIN_GLANCE = 6
// Room for the eight lines shown, whatever they say, so what is below stays put.
const LINES_HEIGHT = 14

const view = atom(
  { plugin: 'synced-lyrics', key: 'view' } as const,
  { kind: 'loading' } as PlayerView,
  { shape: 'view-1' },
)
const lyrics = atom({ plugin: 'synced-lyrics', key: 'lyrics' } as const, null as Lyrics, { shape: 'lyrics-1' })
// Read while drawing only where nothing draws itself: a pane redrawn on a timer
// puts the focus back on the last button pressed, and scrolls up to it.
const activeLine = atom({ plugin: 'synced-lyrics', key: 'activeLine' } as const, -1)
const isWhole = atom({ plugin: 'synced-lyrics', key: 'isWhole' } as const, false)

// Checking `is running` first keeps a poll from launching the player.
const STATUS = `
if application "Spotify" is not running then return "closed"
tell application "Spotify"
  if player state is stopped then return "idle"
  set sep to character id 31
  set t to current track
  return "track" & sep & (player state as string) & sep & (name of t) & sep & (artist of t) & sep & (album of t) & sep & ((duration of t) div 1000) & sep & ((player position) * 1000 div 1)
end tell`

const seekTo = (seconds: number) =>
  `if application "Spotify" is running then tell application "Spotify" to set player position to ${seconds}`

const parse = (stdout: string): { next: PlayerView; ms: number } => {
  const [kind, state, name, artist, album, duration, ms] = stdout.replace(/\n$/, '').split('\u001f')

  if (kind === 'closed' || kind === 'idle') return { next: { kind }, ms: 0 }
  if (kind !== 'track') return { next: { kind: 'error', message: '讀不懂 Spotify 的回應' }, ms: 0 }

  return {
    next: {
      kind,
      track: {
        isPlaying: state === 'playing',
        name: name ?? '',
        artist: artist ?? '',
        album: album ?? '',
        duration: Number(duration) || 0,
      },
    },
    ms: Number(ms) || 0,
  }
}

const explain = (stderr: string): string =>
  stderr.includes('-1743')
    ? '沒有控制 Spotify 的權限。請到「系統設定 > 隱私權與安全性 > 自動化」允許。'
    : stderr.trim().slice(0, 200) || '無法連到 Spotify'

let isPolling = false
// Where playback was at the last poll; the line is worked out from it between polls.
let anchor: { ms: number; at: number; isPlaying: boolean } | null = null
let lyricsKey = ''

/** Where the song is now, in milliseconds, reckoned from the last poll. */
const playhead = async ($: EngineInterface) =>
  anchor === null ? 0 : anchor.ms + (anchor.isPlaying ? (await $.clock.now()) - anchor.at : 0)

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
  if (anchor === null) return
  const words = await read($, lyrics)
  if (words === null || words.lines.length === 0) return

  const line = lineAt(words.lines, await playhead($))
  if (line !== (await read($, activeLine))) await update($, activeLine, () => line)
}

const loadLyrics = async ($: EngineInterface, track: Track) => {
  const key = trackKey(track)
  if (key === lyricsKey || track.name === '') return
  lyricsKey = key
  const show = async (value: NonNullable<Lyrics>) => {
    if (lyricsKey === key) await update($, lyrics, () => value)
  }
  const empty = { key, lines: [], plain: '' }
  await show({ ...empty, status: 'loading' })
  await update($, isWhole, () => false)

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

const refresh = async ($: EngineInterface) => {
  let next: PlayerView
  try {
    const { exitCode, stdout, stderr } = await $.process.run(['/usr/bin/osascript', '-e', STATUS], { timeoutMs: 10_000 })
    const heard = exitCode === 0 ? parse(stdout) : { next: { kind: 'error' as const, message: explain(stderr) }, ms: 0 }
    next = heard.next
    anchor =
      next.kind === 'track' ? { ms: heard.ms, at: await $.clock.now(), isPlaying: next.track.isPlaying } : null
  } catch {
    next = { kind: 'error', message: 'Spotify 沒有回應' }
    anchor = null
  }

  if (JSON.stringify(await read($, view)) !== JSON.stringify(next)) await update($, view, () => next)
  if (next.kind === 'track') {
    void loadLyrics($, next.track)
    await followLine($)
  }
}

// The song is looked up only while the pane is open, so a closed one sends
// nothing. One behind another tab, or minimized, keeps its place in the song.
const poll = async ($: EngineInterface) => {
  if (isPolling) return
  isPolling = true
  try {
    const panes = await $.ui.panes()
    if (panes.some(pane => pane.id === PANE && pane.isPlaced !== false)) await refresh($)
    else anchor = null
  } finally {
    isPolling = false
  }
}

const seek = async ($: EngineInterface, ms: number) => {
  const { exitCode, stderr } = await $.process.run(['/usr/bin/osascript', '-e', seekTo(Math.max(0, ms) / 1000)])
  if (exitCode !== 0) $.ui.toast(explain(stderr))
  await refresh($)
}

const retry = async ($: EngineInterface) => {
  lyricsKey = ''
  await refresh($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'lyrics', description: '開啟歌詞面板' })
    void $.ui.open({ id: PANE, title: TITLE }).then(() => poll($))
    $.clock.every(POLL_MS, () => void poll($))
    $.clock.every(LINE_MS, () => void followLine($))

    return next(e)
  })

  on('command.run', { command: 'lyrics' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void poll($)

    return { text: '已開啟歌詞面板。' }
  })

  on('ui.message', { element: 'lines' }, async ($, e) => {
    const { at } = (e.data ?? {}) as { at?: unknown }
    if (typeof at === 'number' && Number.isFinite(at)) await seek($, at)
    const words = await read($, lyrics)

    return words !== null && words.lines.length > 0 ? { props: linesProps(words.lines, await playhead($)) } : {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui
    // Claude Code 2.1.317 (which has no Progress) refuses a Box in a Button.
    const isRich = 'Svg' in ui && 'Progress' in ui
    // VS Code and mobile list Client too, but draw it as an empty Box.
    const canDrawItself = isRich && (e.surface === 'desktop' || e.surface === 'terminal')
    const Client = canDrawItself && 'Client' in ui ? ui.Client : null
    const now = await read($, view)
    const words = await read($, lyrics)
    const isAll = await read($, isWhole)

    if (now.kind === 'loading') return <Text dimColor>正在連線 Spotify…</Text>
    if (now.kind === 'closed') return <Text dimColor>Spotify 沒有開啟。</Text>
    if (now.kind === 'idle') return <Text dimColor>目前沒有播放中的歌曲。</Text>
    if (now.kind === 'error') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text>{now.message}</Text>
          <Button key="retry" label="重試" onPress={() => refresh($)} />
        </Box>
      )
    }

    const { track } = now
    const song = words !== null && words.key === trackKey(track) ? words : null
    const isWidget = e.props.placement === 'widget'
    const line = Client !== null && !isWidget ? -1 : await read($, activeLine)
    const heading = (
      <Box flexDirection="column" minWidth={0}>
        <Text weight="semibold" wrap="truncate-end">{track.name}</Text>
        <Text size="footnote" dimColor wrap="truncate-end">{(isWidget && song?.lines[line]?.words) || track.artist}</Text>
      </Box>
    )

    // The minimized pane may not take clicks, so it only shows.
    if (isWidget) return heading

    const plain = song === null ? [] : song.plain.trim().split('\n')
    const drawn = song === null ? null : linesProps(song.lines, await playhead($))
    const first = Math.max(0, line - LINES_BEFORE)

    return (
      <Box flexDirection="column" gap="lg">
        {heading}
        <Box flexDirection="column" gap="sm">
          {song === null || drawn === null || song.status === 'loading' ? (
            <Text dimColor>正在找歌詞…</Text>
          ) : song.status === 'missing' ? (
            <Text dimColor>找不到這首歌的歌詞。</Text>
          ) : song.status === 'instrumental' ? (
            <Text dimColor>純音樂，沒有歌詞。</Text>
          ) : song.status === 'failed' ? (
            <Button key="retry-lyrics" label="歌詞載入失敗，重試" onPress={() => retry($)} />
          ) : song.lines.length > 0 && Client !== null ? (
            <Client key="lines" module="./lines.tsx" width="100%" height={LINES_HEIGHT} props={drawn} />
          ) : song.lines.length > 0 ? (
            song.lines.slice(first, first + LINES_BEFORE + 1 + LINES_AFTER).map((row, i) => {
              const isSung = first + i === line
              const text = (
                <Text size={isSung ? 'heading' : 'body'} weight={isSung ? 'semibold' : 'regular'} dimColor={!isSung}>
                  {row.words || '♪'}
                </Text>
              )

              return (
                <Button key={`line-${first + i}`} label={row.words || '♪'} plain onPress={() => seek($, row.at)}>
                  {isRich ? <Box>{text}</Box> : text}
                </Button>
              )
            })
          ) : (
            <Box flexDirection="column" gap="xs">
              {plain.slice(0, isAll ? plain.length : PLAIN_GLANCE).map(row => (
                <Text>{row || ' '}</Text>
              ))}
              {plain.length > PLAIN_GLANCE && (
                <Box>
                  <Button
                    key="whole-lyrics"
                    label={isAll ? '收合' : '顯示全部'}
                    plain
                    dimColor
                    onPress={() => update($, isWhole, () => !isAll)}
                  />
                </Box>
              )}
            </Box>
          )}
        </Box>
      </Box>
    )
  })
}
