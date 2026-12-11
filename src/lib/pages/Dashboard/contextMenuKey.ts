/** The keys that open a context menu from the keyboard: the ContextMenu key, or Shift+F10. */
export const isContextMenuKey = (event: { key: string; shiftKey: boolean }) =>
  event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')
