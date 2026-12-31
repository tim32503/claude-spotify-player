import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'synced-lyrics',
  component: 'Pane',
  requestId: 'lyrics',
  props: {
    title: '歌詞',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const ran = (stdout: string, exitCode = 0, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})
const answered = (body: unknown, status = 200) => ({
  value: { status, ok: status === 200, headers: {}, text: JSON.stringify(body) },
})
const TRACK = ['track', 'playing', '測試曲', '歌手', '專輯', '182', '13000'].join('\u001f') + '\n'
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const

/** The player and LRCLIB, with the pane open and in front unless told otherwise. */
const world = (on: On, player: () => ReturnType<typeof ran>, answer: (url: string) => ReturnType<typeof answered>) => {
  const seen = { urls: [] as string[], argv: [] as string[], isOpen: true, isShown: true }
  on('command.register', () => ({ value: { command: 'lyrics' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({
    value: seen.isOpen
      ? [{ id: 'lyrics', title: '歌詞', isShown: seen.isShown, isFocused: false, isPlaced: true }]
      : [],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    seen.argv.push(e.argv.join(' '))
    return player()
  })
  on('http.fetch', (_, e) => {
    seen.urls.push(e.url)
    return answer(e.url)
  })
  return seen
}

test('follows synced lyrics between polls, and seeks to a pressed line', async ($, on) => {
  const time = mock.clock(on)
  const seen = world(on, () => ran(TRACK), url =>
    url.includes('/get?')
      ? answered({}, 404)
      : answered([
          { duration: 300, syncedLyrics: '[00:00.00]wrong version' },
          { duration: 183, syncedLyrics: '[00:12.00]line one\n[00:14.00]line two\n[00:59.00]line three' },
        ]),
  )
  await $.session.start(START)
  await time.settle()
  expect(seen.urls.length).toBe(2)
  // LRCLIB alone: this mod must never reach Spotify's servers.
  expect(seen.urls.every(url => url.startsWith('https://lrclib.net/'))).toBe(true)
  expect(seen.argv.every(line => line.startsWith('/usr/bin/osascript '))).toBe(true)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Drawn in the `lines` region, or straight in the pane where there is no Svg.
  const scope = (await ui.find({ key: 'lines' })) === undefined ? {} : { in: 'lines' }
  // The pane's own tree must not hold the lines: a tree that changes with each
  // one is drawn anew, and the person's scroll position moves.
  if (scope.in !== undefined) expect(await ui.find({ type: 'Text', text: /line one/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /line one/, ...scope }))?.props.weight).toBe('semibold')
  expect(await ui.find({ type: 'Text', text: /wrong/, ...scope })).toBeUndefined()

  await time.advance(1500)
  await ui.advance(300)
  expect((await ui.find({ type: 'Text', text: /line one/, ...scope }))?.props.weight).toBe('regular')
  expect((await ui.find({ type: 'Text', text: /line two/, ...scope }))?.props.weight).toBe('semibold')

  await ui.press({ key: 'line-2' })
  expect(seen.argv.some(line => line.endsWith('set player position to 59'))).toBe(true)
  await ui.unmount()

  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect(await widget.find({ type: 'Text', text: /測試曲/ })).toBeDefined()
  expect(await widget.find({ type: 'Text', text: /line one/ })).toBeDefined()
  expect(await widget.find({ type: 'Button' })).toBeUndefined()
  await widget.unmount()
})

test('draws the lines on every surface', async ($, on) => {
  const time = mock.clock(on)
  world(on, () => ran(TRACK), () => answered({ duration: 182, syncedLyrics: '[00:12.00]line one' }))
  await $.session.start(START)
  await time.settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const scope = (await ui.find({ key: 'lines' })) === undefined ? {} : { in: 'lines' }
    expect(await ui.find({ type: 'Text', text: /line one/, ...scope })).toBeDefined()
    await ui.unmount()
  }
})

test('looks nothing up while the pane is closed', async ($, on) => {
  const time = mock.clock(on)
  const seen = world(on, () => ran(TRACK), () => answered([]))
  seen.isOpen = false
  await $.session.start(START)
  await time.settle()
  await time.advance(10_000)
  expect(seen.urls.length + seen.argv.length).toBe(0)
  seen.isOpen = true
  await time.advance(2000)
  await time.settle()
  expect(seen.urls.length).toBe(2)
})

test('keeps its place in the song behind another tab', async ($, on) => {
  const time = mock.clock(on)
  let ms = 13_000
  const seen = world(on, () => ran(TRACK.replace('13000', String(ms))), () =>
    answered({ duration: 182, syncedLyrics: '[00:12.00]line one\n[00:16.00]line two' }),
  )
  await $.session.start(START)
  await time.settle()
  seen.isShown = false
  for (let i = 0; i < 2; i += 1) {
    ms += 2000
    await time.advance(2000)
  }
  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect(await widget.find({ type: 'Text', text: /line two/ })).toBeDefined()
  await widget.unmount()
})

for (const [name, answer, find] of [
  ['missing', answered([]), { type: 'Text', text: /找不到/ }],
  ['unreachable', answered({}, 500), { key: 'retry-lyrics' }],
  ['unsynced', answered([{ duration: 300, plainLyrics: 'only words\n2\n3\n4\n5\n6\nlast words' }]), { type: 'Text', text: /only words/ }],
  ['instrumental', answered([{ duration: 182, instrumental: true }]), { type: 'Text', text: /純音樂/ }],
] as const) {
  test(`says so when lyrics are ${name}`, async ($, on) => {
    const time = mock.clock(on)
    const seen = world(on, () => ran(TRACK), () => answer)
    await $.session.start(START)
    await time.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find(find)).toBeDefined()
    if (name === 'unsynced') {
      expect(await ui.find({ type: 'Text', text: /last words/ })).toBeUndefined()
      await ui.press({ key: 'whole-lyrics' })
      expect(await ui.find({ type: 'Text', text: /last words/ })).toBeDefined()
    }
    if (name === 'unreachable') {
      const before = seen.urls.length
      await ui.press({ key: 'retry-lyrics' })
      await time.settle()
      expect(seen.urls.length).toBe(before + 1)
    }
    await ui.unmount()
  })
}

for (const [name, answer, words] of [
  ['closed', ran('closed\n'), /沒有開啟/],
  ['idle', ran('idle\n'), /沒有播放中/],
  ['denied', ran('', 1, 'Not authorized (-1743)'), /自動化/],
] as const) {
  test(`explains itself when the player is ${name}`, async ($, on) => {
    const time = mock.clock(on)
    const seen = world(on, () => answer, () => answered([]))
    await $.session.start(START)
    await time.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: words })).toBeDefined()
    expect(seen.urls.length).toBe(0)
    await ui.unmount()
  })
}
