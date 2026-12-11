import React from 'react'
import { darkColorTokens as c } from '../components/themeTokens'

// A preview of the dark theme, so it always uses the dark tokens. Decorative: the
// option it illustrates carries the label.
export default () => (
  <svg width='75' height='75' viewBox='0 0 75 75' fill='none' xmlns='http://www.w3.org/2000/svg' aria-hidden='true' focusable='false'>
    <path d='M0.791016 10.4854C0.791016 4.9625 5.26817 0.485352 10.791 0.485352H64.8203C70.3432 0.485352 74.8203 4.9625 74.8203 10.4854V64.5146C74.8203 70.0375 70.3432 74.5146 64.8203 74.5146H10.791C5.26817 74.5146 0.791016 70.0375 0.791016 64.5146V10.4854Z' fill={c.canvasBase} stroke={c.separator} />
    <path d='M16.4785 32.8281H66.5234V36.4902H16.4785V32.8281Z' fill={c.textSecondary} />
    <path d='M8.32422 8.93652H24.6309V22.8281H8.32422V8.93652Z' fill={c.textSecondary} />
    <path d='M16.4785 42.8281H66.5234V46.4902H16.4785V42.8281Z' fill={c.textSecondary} />
    <path d='M16.4785 52.8281H66.5234V56.4902H16.4785V52.8281Z' fill={c.textSecondary} />
  </svg>
)
