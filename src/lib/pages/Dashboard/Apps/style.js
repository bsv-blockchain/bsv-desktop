export default theme => ({
  apps_view: {
    padding: '1em 1em 2em 1em'
  },
  gridItem: {
    minHeight: '14em',
    minWidth: '10em',

    '@media (max-width: 4000px) and (min-width: 1401px)': {
      minHeight: '10em',
      maxWidth: '16em',
      minWidth: '15em'
    },
    '@media (max-width: 1400px) and (min-width: 1201px)': {
      minHeight: '10em',
      maxWidth: '16em',
      minWidth: '10em'
    },
    '@media (max-width: 1200px) and (min-width: 1001px)': {
      minHeight: '10em',
      minWidth: '10em'
    },
    '@media (max-width: 1000px) and (min-width: 900px)': {
      minHeight: '10em',
      minWidth: '8em'
    },
    '@media (max-width: 899px) and (min-width: 500px)': {
      minHeight: '10em',
      minWidth: '8em'
    },
    '@media (max-width: 499px) and (min-width: 0)': {
      minHeight: '8em',
      minWidth: '4em'
    }
  }
})
