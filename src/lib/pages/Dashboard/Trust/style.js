export default theme => ({
  // As wide and as placed as the other settings pages (Wallet settings: 880, from the page's edge).
  root: {
    maxWidth: '880px'
  },
  section: {
    marginBottom: theme.spacing(4)
  },
  oracle_link_container: {
    display: 'flex',
    padding: '6px 0px',
    flexDirection: 'row',
    '@media (max-width: 680px) and (min-width: 0px)': {
      flexDirection: 'column',
      alignItems: 'center'
    },
    justifyContent: 'center',
    gap: '2px'
  },
  oracle_link: {
    margin: '0 auto',
    minWidth: '10em',
    padding: '0.8em',
    // A filled tile, not an outlined one: the fill deepens on hover.
    backgroundColor: theme.tokens.fillTertiary,
    borderRadius: '12px',
    '&:hover': {
      backgroundColor: theme.tokens.fillSecondary
    }
  },
  oracle_icon: {
    width: '2em',
    height: '2em',
    borderRadius: '6px'
  },
  oracle_button: {
    borderRadius: '10px'
  },
  oracle_open_title: {
    textDecoration: 'bold',
    marginTop: '2em'
  },
  content_wrap: {
    display: 'grid'
  },
  trust_threshold: {
    width: '100%',
    marginBottom: theme.spacing(1),
    placeSelf: 'center'
  },
  master_grid: {
    display: 'grid',
    gridTemplateColumns: '3fr 2fr',
    alignItems: 'center',
    gridColumnGap: theme.spacing(3),
    [theme.breakpoints.down('md')]: {
      gridTemplateColumns: '1fr',
      gridRowGap: theme.spacing(3)
    }
  },
  entity_icon_name_grid: {
    display: 'grid',
    gridTemplateColumns: '4em 1fr',
    alignItems: 'center',
    gridGap: theme.spacing(2),
    padding: theme.spacing(1),
    borderRadius: '6px'
  },
  clickable_entity_icon_name_grid: {
    display: 'grid',
    gridTemplateColumns: '4em 1fr',
    alignItems: 'center',
    gridGap: theme.spacing(2),
    cursor: 'pointer',
    transition: 'all 0.3s',
    padding: theme.spacing(1),
    borderRadius: '6px',
    '&:hover': {
      boxShadow: theme.shadows[3]
    },
    '@media (prefers-reduced-motion: reduce)': {
      transition: 'none'
    }
  },
  entity_icon: {
    width: '4em',
    height: '4em',
    borderRadius: '6px'
  },
  fields_display: {
    padding: theme.spacing(2),
    backgroundColor: theme.tokens.fillTertiary,
    borderRadius: theme.shape.borderRadius * 3,
    marginTop: theme.spacing(2)
  },
  slider_label_grid: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr',
    alignItems: 'center',
    gridGap: theme.spacing(2)
  },
  slider_label_delete_grid: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr auto',
    alignItems: 'center',
    gridGap: theme.spacing(2)
  }
})
