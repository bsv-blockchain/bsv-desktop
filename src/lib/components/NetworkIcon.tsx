import type { SvgIconProps } from '@mui/material'
import { FlaskOutlineIcon, GlobeOutlineIcon, LayersOutlineIcon, SpeedometerOutlineIcon } from './icons'

/**
 * One icon per network, shared by the header's network button and the network sheet:
 * the world for Mainnet (real money), a flask for Testnet, layers for TeraTestNet's large-scale
 * testing, a speedometer for Tera Scaling.
 */
const ICONS = { main: GlobeOutlineIcon, test: FlaskOutlineIcon, ttn: LayersOutlineIcon, tstn: SpeedometerOutlineIcon } as const

export default function NetworkIcon({ network, ...props }: { network: string } & SvgIconProps) {
  const Icon = ICONS[network as keyof typeof ICONS] ?? GlobeOutlineIcon
  return <Icon {...props} />
}
