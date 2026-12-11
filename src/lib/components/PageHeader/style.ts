import { Theme } from '@mui/material/styles'

export default (theme: Theme) => ({
  top_grid: {
    display: 'grid',
    gridTemplateColumns: 'auto auto 1fr auto',
    alignItems: 'center',
    gridGap: theme.spacing(2),
    boxSizing: 'border-box',
    minWidth: 0,
    '& h1': { overflowWrap: 'anywhere' },
    // On narrow windows the action moves to its own row instead of being hidden (WCAG 1.4.10).
    [theme.breakpoints.down('sm')]: {
      gridTemplateColumns: 'auto auto 1fr',
    },
  },
  subheading: {
    marginTop: theme.spacing(1),
    // Reserves room while the subheading's content loads.
    minHeight: '3em',
  },
  app_icon: {
    width: '5em',
    height: '5em',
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
