import { useEffect, useState } from 'react'
import isImageUrl from '../../utils/isImageUrl'
import { generateDefaultIcon } from '../../constants/popularApps'

/** An app label as AppChip shows it: no `babbage_app_` prefix and no http(s) scheme. */
export function normalizeAppLabel (label: string): string {
  if (label.startsWith('babbage_app_')) label = label.substring(12)
  if (label.startsWith('https://')) label = label.substring(8)
  if (label.startsWith('http://')) label = label.substring(7)
  return label
}

/**
 * Who an app is: its manifest name and its icon (favicon, else a generated one), cached in
 * localStorage. AppChip's lookup, shared so permission prompts show the same identity.
 */
export function useAppIdentity (rawLabel: string) {
  const label = normalizeAppLabel(rawLabel)
  const [parsedLabel, setParsedLabel] = useState(label)
  const [appIconImageUrl, setAppIconImageUrl] = useState(generateDefaultIcon(label))
  const [imageError, setImageError] = useState(false)

  // Reset state values when label changes to prevent stale data
  useEffect(() => {
    // When label changes, reset to default state first to avoid showing stale data
    setParsedLabel(label)
    setAppIconImageUrl(generateDefaultIcon(label))
    setImageError(false)
  }, [label])

  // Handle data fetching in a separate effect
  useEffect(() => {
    // A lookup for an earlier label (or an unmounted chip) must not land: a permission prompt
    // that has moved on to another site would otherwise show the previous site's name and icon.
    let cancelled = false
    const fetchAndCacheData = async () => {

      // Generate unique keys for this label
      const faviconKey = `favicon_label_${label}`
      const manifestKey = `manifest_label_${label}`

      // Try to load favicon from local storage
      const cachedFavicon = window.localStorage.getItem(faviconKey)
      if (cachedFavicon && !cancelled) {
        setAppIconImageUrl(cachedFavicon)
      }

      // Always try to fetch the latest favicon
      const faviconUrl = `https://${label}/favicon.ico`
      if (await isImageUrl(faviconUrl) && !cancelled) {
        setAppIconImageUrl(faviconUrl)
        window.localStorage.setItem(faviconKey, faviconUrl)
      }

      // Try to load manifest from local storage
      const cachedManifest = window.localStorage.getItem(manifestKey)
      if (cachedManifest && !cancelled) {
        try {
          const manifest = JSON.parse(cachedManifest)
          if (manifest && manifest.name) {
            setParsedLabel(manifest.name)
          }
        } catch (e) {
          console.error('Error parsing cached manifest:', e)
          // If cache is corrupted, remove it
          window.localStorage.removeItem(manifestKey)
        }
      }

      try {
        const protocol = label.startsWith('localhost:') ? 'http' : 'https';
        const url = `${protocol}://${label}/manifest.json`;
        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Network response was not ok: ${response.status} ${response.statusText}`);
        }

        const manifestResponse = await response.json();

        if (manifestResponse.name && !cancelled) {
          setParsedLabel(manifestResponse.name);
          window.localStorage.setItem(manifestKey, JSON.stringify(manifestResponse)); // Cache the manifest data
        }
      } catch (error) {
        console.error('Fetch error:', error); // Handle fetch errors
      }
    }

    fetchAndCacheData()
    return () => { cancelled = true }
  }, [label])

  return {
    /** the label without prefix or scheme */
    label,
    /** the manifest name, or the label */
    parsedLabel,
    appIconImageUrl,
    /** true once a real favicon was found (not the generated placeholder) */
    hasFavicon: appIconImageUrl !== generateDefaultIcon(label),
    imageError,
    setImageError,
  }
}
