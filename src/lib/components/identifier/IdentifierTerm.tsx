import { useState, type ReactNode, type SyntheticEvent } from 'react'
import { Box } from '@mui/material'
import IdentifierSheet from './IdentifierSheet'

const stop = (event: SyntheticEvent) => event.stopPropagation()

/**
 * The word "identifier" inside running text, as a quiet link that opens the explainer sheet. Use it
 * in a Trans: `<Trans i18nKey="payy_recipient_help" components={{ id: <IdentifierTerm /> }} />`
 * (the tag is <id>, not <link>: the translation parser treats <link> as an empty HTML element).
 *
 * A real <button type="button"> (valid inside the <p> of helper text, never submits a form). Its
 * events stop here, and so do the sheet's (React bubbles them through the portal), so a field or
 * row around it doesn't react.
 */
export default function IdentifierTerm({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>
    <Box component="button" type="button" aria-haspopup="dialog"
      onClick={(event: SyntheticEvent) => { event.stopPropagation(); event.preventDefault(); setOpen(true) }}
      onMouseDown={stop} onPointerDown={stop} onKeyDown={stop} onKeyUp={stop}
      sx={{
        all: 'unset', display: 'inline', font: 'inherit', color: 'inherit', cursor: 'pointer', borderRadius: 0.5,
        textDecoration: 'underline dotted', textDecorationThickness: '1px', textUnderlineOffset: '0.2em',
        '&:hover': { textDecorationStyle: 'solid' },
        '&:focus-visible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 },
      }}>
      {children}
    </Box>
    <Box component="span" sx={{ display: 'contents' }} onClick={stop} onMouseDown={stop} onPointerDown={stop} onKeyDown={stop} onKeyUp={stop} onFocus={stop} onBlur={stop}>
      <IdentifierSheet open={open} onClose={() => setOpen(false)} />
    </Box>
  </>
}
