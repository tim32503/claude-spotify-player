import type { ClientSurface } from 'claude-code'

import type { SliderProps } from '../types'

type Local = {
  isOver: boolean
  isDragging: boolean
  /** Where the person put it, 0 to 1, shown until `value` moves off `from`. */
  held: { at: number; from: number } | null
}

const TICK_MS = 1000

const REST: Local = { isOver: false, isDragging: false, held: null }

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export default function Slider(props: SliderProps, surface: ClientSurface<Local>) {
  const { Box, Text } = surface.elements
  const now = surface.state ?? REST

  // A song's slider asks where the song is, so the pane need not be redrawn.
  if (surface.state === undefined && props.hasTimes) {
    surface.setState(REST)
    surface.every(TICK_MS, () => {
      if (!surface.state?.isDragging) surface.post({ isThin: props.isThin })
    })
  }

  surface.onPointer(event => {
    const last = surface.state ?? REST
    const x = event.fine?.x ?? event.x + 0.5
    const at = Math.min(1, Math.max(0, x / Math.max(1, surface.columns)))

    if (event.type === 'enter') surface.setState({ ...last, isOver: true })
    if (event.type === 'leave') surface.setState({ ...last, isOver: false })
    if (event.type === 'down' && event.button === 'left') {
      surface.setState({ ...last, isDragging: true, held: { at, from: props.value } })
    }
    if (event.type === 'move' && last.isDragging) {
      surface.setState({ ...last, held: { at, from: props.value } })
    }
    if (event.type === 'up' && last.isDragging) {
      surface.setState({ ...last, isDragging: false, held: { at, from: props.value } })
      surface.post({ value: Math.round(at * props.max), isThin: props.isThin })
    }
  })

  const isHeld = now.held !== null && (now.isDragging || now.held.from === props.value)
  const share = isHeld && now.held !== null ? now.held.at : props.value / Math.max(1, props.max)
  const percent = Math.min(100, Math.max(0, Math.round(share * 100)))
  const thickness = !props.isThin ? 1 : now.isOver || now.isDragging ? 0.6 : 0.3

  return (
    <Box flexDirection="column" width="100%">
      <Box height={1} width="100%" alignItems="center">
        <Box width="100%" height={thickness} backgroundColor="promptBorder">
          <Box width={`${percent}%`} height="100%" backgroundColor={props.color} />
        </Box>
      </Box>
      {props.hasTimes && (
        <Box width="100%" justifyContent="space-between">
          <Text size="caption" dimColor={!now.isDragging} tabular>{clock(share * props.max)}</Text>
          <Text size="caption" dimColor tabular>{clock(props.max)}</Text>
        </Box>
      )}
    </Box>
  )
}
