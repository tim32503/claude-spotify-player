import type { ClientSurface } from 'claude-code'

import type { LinesProps } from '../types'

const TICK_MS = 300

// The sung line moves every few seconds. Drawn here, it changes this region
// alone: a pane redrawn on a timer moves the person's scroll position.
export default function Lines({ rows, sung }: LinesProps, surface: ClientSurface<{ isTicking: true }>) {
  const { Box, Button, Text } = surface.elements

  if (surface.state === undefined) {
    surface.setState({ isTicking: true })
    surface.every(TICK_MS, () => surface.post({}))
  }

  return (
    <Box flexDirection="column" gap="sm" width="100%" height="100%" overflow="hidden">
      {rows.map(row => (
        <Button key={`line-${row.index}`} label={row.words} plain onPress={() => surface.post({ at: row.at })}>
          <Box>
            <Text
              size={row.index === sung ? 'heading' : 'body'}
              weight={row.index === sung ? 'semibold' : 'regular'}
              dimColor={row.index !== sung}
            >
              {row.words}
            </Text>
          </Box>
        </Button>
      ))}
    </Box>
  )
}
