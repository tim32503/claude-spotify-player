import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { ACCENT } from '../hooks/icons'

const PANE = {
  plugin: 'sidetrack',
  component: 'Pane',
  requestId: 'sidetrack',
  props: {
    title: 'Sidetrack',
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
const TRACK = ['track', 'paused', '測試曲', '歌手', '專輯', '', '182', '13000', '49', 'true', 'false', 'spotify:track:zzzzzzzzzz'].join('\u001f') + '\n'

test('shows the track and sends controls, on every surface', async ($, on) => {
  const scripts: string[] = []
  const time = mock.clock(on)
  mock.store(on)
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const script = e.argv[2] ?? ''
    scripts.push(script)
    return ran(script.includes('character id 31') ? TRACK : '')
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /測試曲/ }))?.text).toBe('測試曲')
    await ui.press({ key: 'toggle' })
    expect(scripts.some(s => s.endsWith('to playpause'))).toBe(true)
    await ui.press({ key: 'louder' })
    expect(scripts.some(s => s.endsWith('set sound volume to 60'))).toBe(true)
    await ui.press({ key: 'shuffle' })
    expect(scripts.some(s => s.endsWith('set shuffling to false'))).toBe(true)
    await ui.unmount()
  }
})

for (const [name, answer, words] of [
  ['closed', ran('closed\n'), /沒有開啟/],
  ['idle', ran('idle\n'), /沒有播放中/],
  ['denied', ran('', 1, 'Not authorized (-1743)'), /自動化/],
] as const) {
  test(`explains itself when ${name}`, async ($, on) => {
    const time = mock.clock(on)
  mock.store(on)
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('command.register', () => ({ value: { command: 'sidetrack' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('process.run', () => answer)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await time.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: words })).toBeDefined()
    await ui.unmount()
  })
}

test('polls only while the pane is open', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on)
  let isOpen = true
  let runs = 0
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({
    value: isOpen
      ? [{ id: 'sidetrack', title: 'Sidetrack', isShown: true, isFocused: false, isPlaced: true }]
      : [],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => {
    runs += 1
    return ran('idle\n')
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const atStart = runs
  await time.advance(4000)
  expect(runs).toBe(atStart + 2)
  isOpen = false
  await time.advance(10_000)
  expect(runs).toBe(atStart + 2)
})

const answered = (body: unknown, status = 200) => ({
  value: { status, ok: status === 200, headers: {}, text: JSON.stringify(body) },
})

test('shows the song and its source alone when minimized', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on)
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ran(TRACK))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const widget = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, placement: 'widget' } })
    expect(await widget.find({ type: 'Text', text: /測試曲/ })).toBeDefined()
    expect(await widget.find({ type: 'Button' })).toBeUndefined()
    const mark = (await widget.find({ type: 'Svg' })) ?? (await widget.find({ type: 'Text', text: 'Spotify' }))
    expect(mark === undefined ? surface : 'marked').toBe('marked')
    await widget.unmount()
  }
})

test('leads back to the song in Spotify, on every surface', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on)
  const opened: string[] = []
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    if (e.argv[0] === '/usr/bin/open') opened.push(e.argv.slice(1).join(' '))
    return ran(TRACK)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const isDrawn = (await ui.find({ type: 'Svg' })) !== undefined
    expect(surface === 'terminal' ? (await ui.find({ key: 'open-spotify' }))?.text : isDrawn).toBe(surface === 'terminal' ? '在 Spotify 開啟' : true)
    await ui.press({ key: 'open-spotify' })
    expect(opened.pop()).toBe('spotify:track:zzzzzzzzzz')
    if ((await ui.find({ type: 'Svg' })) !== undefined) {
      await ui.press({ key: 'open-title' })
      expect(opened.pop()).toBe('spotify:track:zzzzzzzzzz')
    }
    await ui.unmount()
  }
})

test('dragging the bar seeks once, on release, and keeps its place meanwhile', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on)
  const scripts: string[] = []
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    scripts.push(e.argv[2] ?? '')
    return ran(TRACK)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.resize({ columns: 40, rows: 2, in: 'seek' })
  const seeks = () => scripts.filter(s => s.includes('set player position'))

  await ui.pointer({ type: 'down', x: 5, y: 0, fine: { x: 5, y: 0 }, button: 'left', in: 'seek' })
  await ui.pointer({ type: 'move', x: 20, y: 0, fine: { x: 20, y: 0 }, button: 'left', in: 'seek' })
  expect(seeks().length).toBe(0)
  await ui.pointer({ type: 'up', x: 20, y: 0, fine: { x: 20, y: 0 }, button: 'left', in: 'seek' })
  await time.settle()
  expect(seeks().length).toBe(1)
  // 2.1.317 reports whole cells only, which lands two seconds on.
  expect(/set player position to 9[13]$/.test(seeks()[0] ?? '')).toBe(true)

  await ui.post({ value: 'x" & quit' }, { in: 'seek' })
  expect(seeks().length).toBe(1)
  await ui.press({ key: 'repeat' })
  expect(scripts.some(s => s.endsWith('set repeating to true'))).toBe(true)
  await ui.unmount()
})

/** A store the test can look into. */
const keep = (on: On, entries: Record<string, unknown> = {}) => {
  const held = new Map(Object.entries(entries))
  on('store.get', (_, e) => ({ value: held.get(e.key) }))
  on('store.set', (_, e) => {
    held.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    held.delete(e.key)
    return { value: undefined }
  })
  return held
}

test('saves a pasted playlist, plays it, and removes it', async ($, on) => {
  const time = mock.clock(on)
  const held = keep(on)
  const scripts: string[] = []
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', () => answered({ title: 'Focus' }))
  on('process.run', (_, e) => {
    scripts.push(e.argv[2] ?? '')
    return ran(TRACK)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'picker' })
  await ui.press({ key: 'manage' })

  await ui.input({ key: 'add-0', text: 'not a link' })
  await time.settle()
  expect(await ui.find({ key: 'add-0' })).toBeDefined()

  await ui.input({ key: 'add-0', text: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc' })
  await time.settle()
  await ui.input({ key: 'add-1', text: 'https://open.spotify.com/intl-zh/album/4aawyAB9vmqN3uQ7FjRGTy 工作用' })
  await time.settle()
  await ui.press({ key: 'manage' })
  expect(await ui.find({ key: 'add-2' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', text: /Focus/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /工作用/ })).toBeDefined()
  expect(JSON.stringify(held.get('playlists')).includes('工作用')).toBe(true)
  expect(JSON.stringify(held.get('playlists')).includes('Focus')).toBe(false)

  await ui.press({ key: 'play-spotify:playlist:37i9dQZF1DXcBWIGoYBM5M' })
  expect(scripts.some(s => s.endsWith('play track "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M"'))).toBe(true)
  expect((await ui.find({ type: 'Text', text: /Focus/ }))?.props.weight).toBe('semibold')
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'remove-spotify:playlist:37i9dQZF1DXcBWIGoYBM5M' })
  await time.settle()
  await ui.press({ key: 'manage' })
  expect(await ui.find({ type: 'Button', text: /Focus/ })).toBeUndefined()
  await ui.unmount()
})

/** A keychain and Spotify's two services, as the sign-in meets them. */
const CLIENT_ID = '0123456789abcdef0123456789abcdef'

const spotify = (on: On, held: object | null, mayLike = () => true) => {
  const seen = { toasts: [] as string[], deleteCode: 0, beforeToken: async () => {}, oldKeychain: 'old', keychain: held === null ? '' : btoa(JSON.stringify(held)), calls: [] as string[], argv: [] as string[] }
  let access = 1
  let isLiked = true
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    seen.argv.push(e.argv.join(' '))
    if (e.argv[0] === '/usr/bin/perl') {
      const state = /[?&]state=([^&]+)/.exec(e.argv[4] ?? '')?.[1]
      return ran(`code=the-code&state=${state}`)
    }
    if (e.argv[1] === '-i') {
      seen.keychain = / -w (\S+)/.exec(String(e.init?.stdin ?? ''))?.[1] ?? ''
      return ran('')
    }
    // The mod's former name had an item of its own.
    if (e.argv[1] === 'delete-generic-password' && seen.deleteCode !== 0) return ran('', seen.deleteCode)
    if (e.argv.includes('claude-spotify-player')) {
      seen.oldKeychain = ''
      return ran('')
    }
    if (e.argv[1] === 'delete-generic-password') seen.keychain = ''
    if (e.argv[0] === '/usr/bin/security') return ran(seen.keychain, seen.keychain === '' ? 44 : 0)
    return ran(TRACK)
  })
  on('http.fetch', async (_, e) => {
    seen.calls.push(`${e.init?.method ?? 'GET'} ${e.url} ${e.init?.body ?? ''}`)
    if (e.url.endsWith('/api/token')) {
      await seen.beforeToken()
      access += 1
      return answered({ access_token: `access-${access}`, refresh_token: `refresh-${access}`, expires_in: 3600 })
    }
    if (e.url.includes('/me/playlists')) {
      const items = Array.from({ length: 10 }, (_, i) => ({ name: `List ${i}`, uri: `spotify:playlist:abcdefghij${i}` }))
      return answered({ items: [null, ...items], next: null })
    }
    if (e.url.includes('/me/library')) {
      if (!mayLike()) return answered({}, 403)
      if (e.url.includes('/contains')) return answered([isLiked])
      isLiked = e.init?.method === 'PUT'
      return { value: { status: 200, ok: true, headers: {}, text: '' } }
    }
    if (e.url.includes('/search?')) {
      if (e.url.includes('q=broken')) return answered({}, 500)
      if (e.url.includes('q=nothing')) return answered({ tracks: { items: [] } })
      return answered({
        tracks: {
          items: [
            null,
            { name: 'Song A', uri: 'spotify:track:aaaaaaaaaa', artists: [{ name: 'Singer' }], album: { uri: 'spotify:album:bbbbbbbbbb' } },
            { name: 'Bad', uri: 'spotify:track:x" & quit & "' },
          ],
        },
        albums: { items: [{ name: 'Album B', uri: 'spotify:album:bbbbbbbbbb', artists: [{ name: 'Singer' }] }] },
        playlists: { items: [null, { name: 'List C', uri: 'spotify:playlist:cccccccccc', owner: { display_name: null } }] },
      })
    }
    if (e.url.includes('/me/player/repeat')) return { value: { status: 204, ok: true, headers: {}, text: '' } }
    return answered({ repeat_state: 'context' })
  })
  return seen
}

test('signs in, lists playlists, and cycles to repeat one', async ($, on) => {
  const time = mock.clock(on)
  const held = keep(on)
  const seen = spotify(on, null)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'picker' })
  expect(await ui.find({ key: 'sign-in' })).toBeUndefined()
  expect(await ui.find({ key: 'client-id' })).toBeUndefined()
  await ui.press({ key: 'terms' })
  await ui.press({ key: 'privacy' })
  expect(seen.argv.filter(line => /^\/usr\/bin\/open https:.*(TERMS|PRIVACY)\.md$/.test(line)).length).toBe(2)
  await ui.press({ key: 'agree' })
  await time.settle()
  await ui.input({ key: 'client-id', text: 'nonsense' })
  await time.settle()
  expect(await ui.find({ key: 'client-id' })).toBeDefined()
  await ui.input({ key: 'client-id', text: ` ${CLIENT_ID} ` })
  await time.settle()
  await ui.press({ key: 'sign-in' })
  await time.settle()

  const exchange = seen.calls.find(call => call.includes('grant_type=authorization_code')) ?? ''
  expect(exchange.includes('code=the-code')).toBe(true)
  expect(/code_verifier=[\w-]{43,128}(&|$)/.test(exchange)).toBe(true)
  expect(exchange.includes(`client_id=${CLIENT_ID}`)).toBe(true)
  expect(exchange.includes('client_secret')).toBe(false)
  expect(seen.oldKeychain).toBe('')
  expect(seen.argv.some(line => line.includes('refresh-2') || line.includes(seen.keychain))).toBe(false)
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeDefined()
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij9' })).toBeUndefined()
  await ui.press({ key: 'whole' })
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij9' })).toBeDefined()

  await ui.press({ key: 'repeat' })
  await time.settle()
  expect(seen.calls.some(call => call.includes('PUT') && call.includes('state=track'))).toBe(true)

  // Pinned last of ten, it moves into the first six.
  await ui.press({ key: 'whole' })
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij9' })).toBeUndefined()
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'pin-spotify:playlist:abcdefghij9' })
  await ui.press({ key: 'manage' })
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij9' })).toBeDefined()
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij5' })).toBeUndefined()
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'pin-spotify:playlist:abcdefghij9' })
  await ui.press({ key: 'manage' })
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij9' })).toBeUndefined()

  await ui.press({ key: 'manage' })
  await ui.press({ key: 'pin-spotify:playlist:abcdefghij9' })
  await ui.press({ key: 'erase' })
  await ui.press({ key: 'erase-cancel' })
  expect(seen.keychain === '').toBe(false)
  await ui.press({ key: 'erase' })
  await ui.press({ key: 'erase-confirm' })
  await time.settle()
  await ui.press({ key: 'manage' })
  expect(seen.keychain).toBe('')
  expect(held.size).toBe(0)
  expect(await ui.find({ key: 'agree' })).toBeDefined()
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeUndefined()
  await ui.unmount()
})

for (const [flow, isAgreeing] of [['sign-in', false], ['renewal', false], ['sign-in', true], ['renewal', true]] as const) {
  test(`erasing during a ${flow} leaves no sign-in behind${isAgreeing ? ', agreed again or not' : ''}`, async ($, on) => {
    const time = mock.clock(on, { now: 1_000_000 })
    const held = keep(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31', pins: ['spotify:playlist:abcdefghij'] })
    const seen = spotify(on, flow === 'sign-in' ? null : { access: 'old', refresh: 'r', expiresAt: 5 })
    let answer = () => {}
    const answered = new Promise<void>(resolve => {
      answer = resolve
    })
    seen.beforeToken = () => answered
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await time.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'picker' })
    if (flow === 'sign-in') await ui.press({ key: 'sign-in' })
    await time.settle()
    expect(seen.calls.some(call => call.includes('/api/token'))).toBe(true)
    await ui.press({ key: 'manage' })
    await ui.press({ key: 'erase' })
    await ui.press({ key: 'erase-confirm' })
    await ui.press({ key: 'manage' })
    if (isAgreeing) await ui.press({ key: 'agree' })
    answer()
    await time.settle()
    expect(seen.keychain).toBe('')
    expect(seen.oldKeychain).toBe('')
    expect([...held.keys()].join(' ')).toBe(isAgreeing ? 'agreedTo' : '')
    expect(seen.calls.some(call => call.includes('api.spotify.com'))).toBe(false)
    expect(await ui.find({ key: isAgreeing ? 'client-id' : 'agree' })).toBeDefined()
    await ui.unmount()
  })
}

test('asks Spotify nothing once another session withdrew the agreement', async ($, on) => {
  const time = mock.clock(on)
  const held = keep(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'picker' })
  await time.settle()
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeDefined()
  held.delete('agreedTo')
  const before = seen.calls.length
  await ui.press({ key: 'repeat' })
  await time.settle()
  expect(seen.calls.length).toBe(before)
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeUndefined()
  await ui.unmount()
})

test('says so when the keychain cannot be emptied', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 })
  seen.deleteCode = 36
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'picker' })
  await ui.press({ key: 'manage' })
  await ui.press({ key: 'erase' })
  await ui.press({ key: 'erase-confirm' })
  await time.settle()
  expect(seen.toasts.some(text => text.includes('沒有刪乾淨'))).toBe(true)
  expect(seen.toasts.some(text => text.includes('已登出'))).toBe(false)
  seen.deleteCode = 44
  await ui.press({ key: 'erase' })
  await ui.press({ key: 'erase-confirm' })
  await time.settle()
  expect(seen.toasts.some(text => text.includes('已登出'))).toBe(true)
  await ui.unmount()
})

test('names saved links after a restart, with nothing playing', async ($, on) => {
  const time = mock.clock(on)
  const link = (id: string) => ({ uri: `spotify:playlist:${id}`, name: '' })
  mock.store(on, { playlists: [link('publicpublic'), link('privateabcd')] })
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ran('idle\n'))
  on('http.fetch', (_, e) => (e.url.includes('publicpublic') ? answered({ title: 'Focus' }) : answered({}, 404)))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', text: /Focus/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /未命名歌單 abcd/ })).toBeDefined()
  expect(await ui.find({ key: 'open-spotify' })).toBeDefined()
  await ui.unmount()
})

test('does not wear Spotify green', () => {
  expect(ACCENT.toLowerCase() === '#1db954' || ACCENT.toLowerCase() === '#1ed760').toBe(false)
})

test('stays signed out until the terms are agreed to', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2020-01-01' })
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'like' })
  await time.settle()
  expect(await ui.find({ key: 'agree' })).toBeDefined()
  expect(seen.calls.length).toBe(0)
  expect(seen.argv.some(line => line.includes('/usr/bin/perl'))).toBe(false)
  // Agreeing goes on with the sign-in still held.
  await ui.press({ key: 'agree' })
  await time.settle()
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeDefined()
  await ui.unmount()
})

test('renews an expired sign-in and keeps the new refresh token', async ($, on) => {
  const time = mock.clock(on, { now: 1_000_000 })
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  const seen = spotify(on, { access: 'old', refresh: 'refresh-old', expiresAt: 5 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'picker' })
  await time.settle()
  expect(seen.calls.some(call => call.includes('refresh_token=refresh-old'))).toBe(true)
  expect(JSON.parse(atob(seen.keychain)).refresh).toBe('refresh-2')
  expect(await ui.find({ key: 'play-spotify:playlist:abcdefghij0' })).toBeDefined()
  await ui.unmount()
})

test('searches, plays a song within its album, and clears', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') {
      await ui.press({ key: 'picker' })
      await ui.press({ key: 'search-toggle' })
      expect(await ui.find({ key: 'manage' })).toBeUndefined()
    }
    await ui.input({ key: 'search', text: ' 晴天 & more ' })
    await time.settle()
    expect(seen.calls.some(call => call.includes(`q=${encodeURIComponent('晴天 & more')}`))).toBe(true)
    expect(await ui.find({ key: 'hit-spotify:album:bbbbbbbbbb' })).toBeDefined()
    expect(await ui.find({ key: 'hit-spotify:playlist:cccccccccc' })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: /Bad/ })).toBeUndefined()

    await ui.press({ key: 'hit-spotify:track:aaaaaaaaaa' })
    expect(
      seen.argv.some(line => line.endsWith('play track "spotify:track:aaaaaaaaaa" in context "spotify:album:bbbbbbbbbb"')),
    ).toBe(true)

    await ui.input({ key: 'search', text: 'nothing' })
    await time.settle()
    expect(await ui.find({ type: 'Text', text: /找不到符合/ })).toBeDefined()
    await ui.input({ key: 'search', text: 'broken' })
    await time.settle()
    expect(await ui.find({ key: 'retry-search' })).toBeDefined()

    await ui.press({ key: 'clear-search' })
    await time.settle()
    expect(await ui.find({ key: 'clear-search' })).toBeUndefined()
    expect(await ui.find({ key: 'search' })).toBeDefined()
    if (surface === 'terminal') {
      await ui.press({ key: 'search-toggle' })
      expect(await ui.find({ key: 'search' })).toBeUndefined()
    }
    await ui.unmount()
  }
})

test('shows, removes and adds a like', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'repeat' })
  await time.settle()
  expect((await ui.find({ key: 'like' }))?.text).toBe('取消按讚')
  await ui.press({ key: 'like' })
  expect(seen.calls.some(call => call.startsWith('DELETE') && call.includes('uris=spotify%3Atrack%3Azzzzzzzzzz'))).toBe(true)
  expect((await ui.find({ key: 'like' }))?.text).toBe('按讚')
  expect(seen.toasts.at(-1)?.includes('已從「按讚的歌曲」移除')).toBe(true)
  await ui.press({ key: 'like' })
  expect(seen.toasts.at(-1)?.includes('已加入「按讚的歌曲」')).toBe(true)
  expect((await ui.find({ key: 'like' }))?.text).toBe('取消按讚')
  await ui.unmount()
})

test('a sign-in from before likes asks for consent once', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on, { clientId: CLIENT_ID, agreedTo: '2026-12-31' })
  let mayLike = false
  const seen = spotify(on, { access: 'a', refresh: 'r', expiresAt: 9_999_999 }, () => mayLike)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'like' })
  expect(seen.argv.some(line => line.includes('/usr/bin/perl') && line.includes('user-library-modify'))).toBe(true)
  mayLike = true
  await ui.press({ key: 'like' })
  expect((await ui.find({ key: 'like' }))?.text).toBe('取消按讚')
  await ui.unmount()
})

test('is not redrawn while a song plays, yet the time moves on', async ($, on) => {
  const time = mock.clock(on)
  mock.store(on)
  on('command.register', () => ({ value: { command: 'sidetrack' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'sidetrack', title: 'Sidetrack' }] as never }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let ms = 13_000
  on('process.run', () => ran(TRACK.replace('paused', 'playing').replace('13000', String(ms))))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await time.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Icons load anew at each redraw, so the row of the tallest keeps its height.
  const hasIcons = (await ui.find({ type: 'Svg' })) !== undefined
  const heights = (await ui.findAll({ type: 'Box' })).map(one => one.props.height)
  expect(!hasIcons || heights.includes(2)).toBe(true)
  // What the last pane drawing handed the slider: a redraw would hand a new value.
  const drawn = async () => JSON.stringify((await ui.find({ key: 'seek' }))?.props)
  const before = await drawn()
  expect(before.includes('"value":13')).toBe(true)

  for (let i = 0; i < 10; i += 1) {
    ms += 2000
    await time.advance(2000)
    await ui.advance(2000)
  }
  expect(await ui.find({ type: 'Text', text: '0:33', in: 'seek' })).toBeDefined()
  expect(await drawn()).toBe(before)
  await ui.unmount()
})
