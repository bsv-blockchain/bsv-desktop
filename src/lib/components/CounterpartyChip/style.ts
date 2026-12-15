export default (theme: any) => ({
  // The picture fills the round avatar (no grey ring of the avatar's own fill around it).
  table_picture: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const
  },
  expiryHoverText: {
    ...theme.templates.expiryHoverText
  },
  // Show expires on hover
  chipContainer: {
    ...theme.templates.chipContainer
  }
})
