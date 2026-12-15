import { forgetIconFailure, iconFailed, rememberIconFailure } from './iconFailures'

/**
 * Whether `url` loads as an image. A URL that failed within the last week isn't asked for again
 * (utils/iconFailures.ts): a site without a favicon would otherwise 404 on every visit.
 */
export default (url: string): Promise<boolean> => {
  if (iconFailed(url)) return Promise.resolve(false)
  const img = new window.Image()
  img.src = url
  return new Promise((resolve) => {
    img.onload = () => { forgetIconFailure(url); resolve(true) }
    img.onerror = () => { rememberIconFailure(url); resolve(false) }
  })
}
