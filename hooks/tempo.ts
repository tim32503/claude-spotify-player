import type { EngineInterface } from 'claude-code'

import type { Tempo } from '../types'

const API = 'https://api.reccobeats.com/v1/audio-features'
// What ReccoBeats takes in one request.
const BATCH = 40
const KEPT = 5000
const DAY_MS = 86_400_000
const RETRY_DAYS = 30

/** `[bpm, key, mode]`, or the day a song was found to have no data. */
type Kept = [number, number, number] | [number]

async function readKept($: EngineInterface) {
  const kept = await $.store.get('tempos')

  return new Map(
    Object.entries(typeof kept === 'object' && kept !== null ? (kept as Record<string, Kept>) : {}).filter(
      ([, one]) => Array.isArray(one) && one.every(Number.isFinite),
    ),
  )
}

type Features = { href?: unknown; tempo?: unknown; key?: unknown; mode?: unknown }

const asKept = (one: Features): Kept | null =>
  typeof one.tempo === 'number' && one.tempo > 0 &&
  Number.isInteger(one.key) && (one.key as number) >= 0 && (one.key as number) < 12 &&
  (one.mode === 0 || one.mode === 1)
    ? [one.tempo, one.key as number, one.mode]
    : null

/** Tempo and key by Spotify ID, asking ReccoBeats only for what is not kept yet. */
export async function loadTempos($: EngineInterface, ids: readonly string[]): Promise<Map<string, Tempo>> {
  const kept = await readKept($)
  const today = Math.floor((await $.clock.now()) / DAY_MS)
  const wanted = [...new Set(ids)].filter(id => {
    const one = kept.get(id)

    return one === undefined || (one.length === 1 && today - one[0] >= RETRY_DAYS)
  })

  const found = new Map<string, Kept>()
  try {
    for (let start = 0; start < wanted.length; start += BATCH) {
      const batch = wanted.slice(start, start + BATCH)
      const { ok, status, text } = await $.http.fetch(`${API}?ids=${batch.join(',')}`, { timeoutMs: 15_000 })
      if (!ok) throw new Error(status === 429 ? '查詢太頻繁，請過一分鐘再試' : `ReccoBeats 回應 ${status}`)
      const { content } = JSON.parse(text) as { content?: Features[] }
      if (!Array.isArray(content)) throw new Error('讀不懂 ReccoBeats 的回應')
      for (const id of batch) found.set(id, [today])
      // It leaves out songs it does not know, so match by link and not by place.
      for (const one of content) {
        const id = batch.find(each => String(one.href).endsWith(`/${each}`))
        const tempo = asKept(one)
        if (id !== undefined && tempo !== null) found.set(id, tempo)
      }
    }
  } finally {
    // Another session may have added some meanwhile; a failure keeps what came before it.
    if (found.size > 0) {
      const all = [...(await readKept($)), ...found]
      await $.store.set('tempos', Object.fromEntries(all.slice(-KEPT)))
    }
  }

  return new Map(
    ids.flatMap(id => {
      const one = found.get(id) ?? kept.get(id)

      return one?.length === 3 ? [[id, { bpm: one[0], key: one[1], isMajor: one[2] === 1 }] as const] : []
    }),
  )
}
