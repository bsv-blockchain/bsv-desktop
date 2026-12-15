/** What this computer calls itself in Messages ("Mac", …), shown to the person who owns it. */
export const deviceLabel = (): string => {
  const p = typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent
  return /mac/i.test(p) ? 'Mac' : /win/i.test(p) ? 'Windows PC' : /linux/i.test(p) ? 'Linux PC' : 'Computer'
}
