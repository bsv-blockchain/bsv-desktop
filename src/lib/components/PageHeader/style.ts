import { Theme } from '@mui/material/styles'

export default (theme: Theme) => ({
  top_grid: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr auto',
    alignItems: 'center',
    gridGap: theme.spacing(2),
    boxSizing: 'border-box',
    minWidth: 0,
    '& h1': { overflowWrap: 'anywhere' },
    // On narrow windows the action moves to its own row instead of being hidden (WCAG 1.4.10).
    [theme.breakpoints.down('sm')]: {
      gridTemplateColumns: 'auto 1fr',
    },
  },
  subheading: {
    marginTop: theme.spacing(1),
  },
  // A rounded tile, the picture cropped to fill it (not stretched).
  app_icon: {
    width: 72,
    height: 72,
    borderRadius: 16,
    objectFit: 'cover' as const,
    display: 'block',
  },
  action_button: {
    [theme.breakpoints.down('sm')]: {
      width: '100%',
    }
  },
  action_cell: {
    [theme.breakpoints.down('sm')]: {
      gridColumn: '1 / -1',
    }
  }
})
