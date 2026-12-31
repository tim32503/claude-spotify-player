#!/usr/bin/env node
// 測試 ReccoBeats 查不查得到你常聽的歌的 BPM 和調性，用來評估 DJ mode 可不可行。
//
// 用法：在 Spotify 桌面版的歌單裡選取歌曲，按 Cmd+C，然後執行
//   pbpaste | node scripts/reccobeats-check.mjs
// 加上 --raw 會印出 ReccoBeats 的原始回應。
//
// 只會把歌曲 ID 傳給 ReccoBeats，把歌曲連結傳給 Spotify 的 oEmbed（查歌名）。
// 不需要登入。

const API = 'https://api.reccobeats.com/v1/audio-features'
const BATCH = 40
const BPM_TOLERANCE = 0.05
const PASS = 0.8
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const TRACK = /(?:open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/g

const isRaw = process.argv.includes('--raw')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const readStdin = async () => {
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
  return text
}

const get = async url => {
  for (let attempt = 0; ; attempt += 1) {
    const answer = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (answer.status !== 429 || attempt === 3) return answer
    const wait = Number(answer.headers.get('retry-after')) || 5
    console.error(`ReccoBeats 要求放慢，等 ${wait} 秒…`)
    await sleep(wait * 1000)
  }
}

const askFeatures = async ids => {
  const answer = await get(`${API}?ids=${ids.join(',')}`)
  const body = await answer.text()
  if (isRaw) console.error(`[${answer.status}] ${body}\n`)
  if (answer.status === 404) return []
  if (!answer.ok) throw new Error(`ReccoBeats 回應 ${answer.status}：${body.slice(0, 200)}`)
  const items = JSON.parse(body).content
  if (!Array.isArray(items)) throw new Error('ReccoBeats 的回應格式和預期不同，請加 --raw 查看')
  return items
}

// 查不到的歌不會出現在回應裡，所以要靠 href 對回 Spotify ID，不能靠順序。
const loadFeatures = async ids => {
  const found = new Map()
  for (let start = 0; start < ids.length; start += BATCH) {
    const batch = ids.slice(start, start + BATCH)
    const items = await askFeatures(batch)
    let strays = 0
    for (const item of items) {
      const id = batch.find(one => String(item.href ?? '').includes(one))
      if (id === undefined) strays += 1
      else found.set(id, item)
    }
    // 有結果對不回去時，剩下的一首一首問。
    if (strays === 0) continue
    for (const id of batch.filter(one => !found.has(one))) {
      const [item] = await askFeatures([id])
      if (item !== undefined) found.set(id, item)
      await sleep(200)
    }
  }
  return found
}

const loadName = async id => {
  try {
    const url = encodeURIComponent(`https://open.spotify.com/track/${id}`)
    const answer = await get(`https://open.spotify.com/oembed?url=${url}`)
    return answer.ok ? ((await answer.json()).title ?? id) : id
  } catch {
    return id
  }
}

const bpmOf = item => (typeof item?.tempo === 'number' && item.tempo > 0 ? item.tempo : null)

const keyOf = item =>
  Number.isInteger(item?.key) && item.key >= 0 && item.key < 12 && (item.mode === 0 || item.mode === 1)
    ? { pitch: item.key, isMajor: item.mode === 1 }
    : null

// Camelot wheel：小調先換成關係大調，再沿五度圈編號（C 大調 = 8B、A 小調 = 8A）。
const camelot = ({ pitch, isMajor }) => ({
  hour: (((isMajor ? pitch : pitch + 3) * 7 + 7) % 12) + 1,
  letter: isMajor ? 'B' : 'A',
})

const isKeyClose = (a, b) => {
  const [one, two] = [camelot(a), camelot(b)]
  const gap = Math.abs(one.hour - two.hour)
  return gap === 0 || (one.letter === two.letter && (gap === 1 || gap === 11))
}

// 同一首歌常被判成一半或兩倍的速度，所以也算相近。
const isBpmClose = (a, b) => [0.5, 1, 2].some(times => Math.abs(b * times - a) / a <= BPM_TOLERANCE)

// 中日韓文字在終端機佔兩格。
const isWide = char => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]/.test(char)
const fit = (text, width) => {
  let used = 0
  let shown = ''
  for (const char of text) {
    const size = isWide(char) ? 2 : 1
    if (used + size > width) break
    used += size
    shown += char
  }
  return shown + ' '.repeat(width - used)
}

const share = (count, total) => `${count}/${total}（${Math.round((count / total) * 100)}%）`

const main = async () => {
  if (process.stdin.isTTY) throw new Error('請先在 Spotify 複製歌曲，再執行：pbpaste | node scripts/reccobeats-check.mjs')
  const ids = [...new Set([...(await readStdin()).matchAll(TRACK)].map(match => match[1]))]
  if (ids.length === 0) throw new Error('沒有讀到歌曲連結。請在歌單裡選取歌曲（不是歌單本身）再按 Cmd+C')

  console.error(`查詢 ${ids.length} 首歌…\n`)
  const features = await loadFeatures(ids)
  const songs = []
  for (let start = 0; start < ids.length; start += 10) {
    const group = ids.slice(start, start + 10)
    const names = await Promise.all(group.map(loadName))
    group.forEach((id, index) => {
      const item = features.get(id)
      songs.push({ name: names[index], bpm: bpmOf(item), key: keyOf(item) })
    })
  }

  const usable = songs.filter(song => song.bpm !== null && song.key !== null)
  const matches = song =>
    usable.filter(other => other !== song && isBpmClose(song.bpm, other.bpm) && isKeyClose(song.key, other.key)).length

  console.log(`${fit('歌名', 36)}  ${fit('BPM', 6)}  ${fit('調性', 8)}  ${fit('Camelot', 7)}  可接的歌`)
  for (const song of songs) {
    const { hour, letter } = song.key === null ? {} : camelot(song.key)
    console.log(
      [
        fit(song.name, 36),
        fit(song.bpm === null ? '—' : song.bpm.toFixed(1), 6),
        fit(song.key === null ? '—' : `${KEYS[song.key.pitch]} ${song.key.isMajor ? '大調' : '小調'}`, 8),
        fit(song.key === null ? '—' : `${hour}${letter}`, 7),
        usable.includes(song) ? matches(song) : '—',
      ].join('  '),
    )
  }

  const total = songs.length
  console.log(`\n有 BPM：        ${share(songs.filter(song => song.bpm !== null).length, total)}`)
  console.log(`有調性：        ${share(songs.filter(song => song.key !== null).length, total)}`)
  console.log(`兩者都有：      ${share(usable.length, total)}`)
  console.log(`至少有一首可接：${share(usable.filter(song => matches(song) > 0).length, total)}`)
  console.log(
    usable.length / total >= PASS
      ? '\n✅ 涵蓋率達到八成，資料量足夠做 DJ mode。'
      : '\n⚠️ 涵蓋率不到八成，建議先試 GetSongBPM 或調整做法。',
  )
  console.log('涵蓋率不代表準確，建議挑幾首熟悉的歌核對 BPM 和調性。')
}

main().catch(error => {
  console.error(`失敗：${error.message}${error.cause?.code ? `（${error.cause.code}）` : ''}`)
  process.exitCode = 1
})
