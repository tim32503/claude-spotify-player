// An Svg is drawn as an isolated image: it cannot inherit the text color, so
// the ink is a gray that reads on light and dark alike.
const INK = '#8b8b8b'
export const GREEN = '#1db954'

const icon = (size: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${body}</svg>`

/** The side an icon was drawn for, in pixels. */
export const sizeOf = (source: string) => Number(/width="(\d+)"/.exec(source)?.[1] ?? 20)

const stroked = (color: string, paths: string) =>
  icon(20, `<g fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`)

const disc = (glyph: string) =>
  icon(40, `<circle cx="12" cy="12" r="12" fill="${GREEN}"/><g fill="#ffffff">${glyph}</g>`)

export const PLAY = disc('<path d="M9.5 7.2v9.6l7.4-4.8z"/>')
export const PAUSE = disc('<rect x="8" y="7.5" width="2.8" height="9" rx="0.8"/><rect x="13.2" y="7.5" width="2.8" height="9" rx="0.8"/>')
export const PREVIOUS = icon(20, `<g fill="${INK}"><rect x="4" y="5" width="2.6" height="14" rx="1"/><path d="M20 5.6v12.8L8.6 12z"/></g>`)
export const NEXT = icon(20, `<g fill="${INK}"><rect x="17.4" y="5" width="2.6" height="14" rx="1"/><path d="M4 5.6v12.8L15.4 12z"/></g>`)

export const shuffle = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<path d="M3 7h3.5c5 0 6 10 11 10H21"/><path d="M3 17h3.5c1.8 0 3-1.2 4-2.8"/><path d="M13.500 9.800c1-1.600 2.200-2.800 4-2.800H21"/><path d="M18.500 4.500L21 7l-2.500 2.500"/><path d="M18.500 14.500L21 17l-2.500 2.500"/>')
export const repeat = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<path d="M4 11V9.500a3 3 0 0 1 3-3h13"/><path d="M17 3.500l3 3-3 3"/><path d="M20 13v1.500a3 3 0 0 1-3 3H4"/><path d="M7 20.500l-3-3 3-3"/>')
export const REPEAT_ONE = stroked(GREEN, '<path d="M4 11V9.500a3 3 0 0 1 3-3h13"/><path d="M17 3.500l3 3-3 3"/><path d="M20 13v1.500a3 3 0 0 1-3 3H4"/><path d="M7 20.500l-3-3 3-3"/><path d="M11 11l1.500-1v5"/>')
export const microphone = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<g transform="rotate(45 12 12)"><circle cx="12" cy="4.800" r="4.300"/><path d="M8.200 7.200h7.600"/><path d="M9.300 11l1.200 9.800a1 1 0 0 0 1 .9h1a1 1 0 0 0 1-.9l1.200-9.800z"/></g>')
export const magnifier = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500L21 21"/>')
export const pin = (isPinned: boolean) =>
  icon(18, `<g transform="rotate(45 12 12)" fill="none" stroke="${isPinned ? GREEN : INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15.500V22"/><path d="M8.500 2.500h7M9.500 2.500v6.300L6 13v2.500h12V13l-3.500-4.200V2.500" fill="${isPinned ? GREEN : 'none'}"/></g>`)
export const TRASH = icon(18, `<g fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.500h16M9 6.500V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2.500M6 6.500l.9 13a1.500 1.500 0 0 0 1.500 1.500h7.200a1.500 1.500 0 0 0 1.500-1.500l.9-13M10 11v5.500M14 11v5.500"/></g>`)
export const heart = (isLiked: boolean) =>
  icon(20, `<path d="M12 20.300C7 16.300 3 13 3 8.900A4.700 4.700 0 0 1 7.700 4.200c1.700 0 3.300.9 4.300 2.400 1-1.500 2.600-2.400 4.300-2.400A4.700 4.700 0 0 1 21 8.900c0 4.100-4 7.400-9 11.400z" fill="${isLiked ? GREEN : 'none'}" stroke="${isLiked ? GREEN : INK}" stroke-width="2" stroke-linejoin="round"/>`)
export const playlist = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<path d="M3 6h12M3 11h12M3 16h6"/><circle cx="15.500" cy="18" r="2.500"/><path d="M18 18V8.500l3 1"/>')
export const record = (isOn: boolean) =>
  stroked(isOn ? GREEN : INK, '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.500"/><path d="M12 6.500a5.500 5.500 0 0 1 5.500 5.500"/>')

const SPEAKER = '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/>'
export const QUIETER = stroked(INK, `${SPEAKER}<path d="M16 12h5"/>`)
export const LOUDER = stroked(INK, `${SPEAKER}<path d="M16 12h5M18.500 9.500v5"/>`)
