import { SvgIcon, type SvgIconProps } from '@mui/material'

/**
 * A window with its left panel: the sidebar toggle. Drawn on Ionicons' 512 canvas with its
 * 32-unit stroke and round joins, so it sits with the generated icons (Ionicons has no panel glyph).
 */
export default function SidebarIcon(props: SvgIconProps) {
  return <SvgIcon viewBox="0 0 512 512" {...props}>
    <rect x="48" y="80" width="416" height="352" rx="48" ry="48" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="32" />
    <path d="M192 80v352" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="32" />
  </SvgIcon>
}
