import { Box, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

/**
 * The recovery words as an ordered list, so screen readers say how many words
 * there are and each one's position (WCAG 1.3.1). The words are BIP39 English,
 * so they are marked lang="en" whatever the UI language (WCAG 3.1.2).
 */
export default function RecoveryPhrase({ phrase, concealed = false }: { phrase: string; /** blurred and hidden from assistive tech until revealed */ concealed?: boolean }) {
  const { t } = useTranslation()
  const words = phrase.trim().split(/\s+/).filter(Boolean)
  return (
    <Box
      component="ol"
      role="list"
      lang="en"
      aria-label={t('a11y_recovery_phrase_list', { total: words.length })}
      aria-hidden={concealed || undefined}
      sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)' }, gap: 1,
        // Concealed: the words blur out (and can't be selected) until the person chooses to see them.
        '& .phrase-word': { transition: 'filter 320ms ease, opacity 320ms ease', ...(concealed ? { filter: 'blur(7px)', opacity: 0.7, userSelect: 'none' } : {}) } }}
    >
      {words.map((word, index) => (
        <Box component="li" key={index} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.5, minHeight: 44, bgcolor: 'action.hover', borderRadius: 2, minWidth: 0 }}>
          <Typography component="span" variant="caption" sx={{ minWidth: '2ch', flexShrink: 0, textAlign: 'right', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{index + 1}</Typography>
          <Typography component="span" variant="subtitle2" className="phrase-word" sx={{ fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere' }}>{word}</Typography>
        </Box>
      ))}
    </Box>
  )
}
