import { Base64String } from "@bsv/sdk";
import isImageUrl from "../../../utils/isImageUrl";
import parseAppManifest from "../../../utils/parseAppManifest";

const getRecentAppsStorageKey = (profileId?: string): string => {
  return profileId ? `brc100_recent_apps_${profileId}` : "brc100_recent_apps";
};

export interface RecentApp {
  name: string;
  iconImageUrl?: string;
  domain: string;
  timestamp: number;
  isPinned?: boolean;
}

interface RecentAppsStorage {
  apps: RecentApp[];
}

interface PaginationOptions {
  limit?: number;
  offset?: number;
  domainsOnly?: boolean;
}

/** Observe connected apps for one saved profile, without mixing other identities. */
export function subscribeRecentApps(profileId: string, notify: (apps: RecentApp[]) => void): () => void {
  const load = () => {
    try { notify(profileId ? getRecentApps(profileId) : []) }
    catch (error) {
      console.warn('[ConnectedApps] Saved apps could not be read:', error)
      notify([])
    }
  }
  const changed = (event: Event) => {
    const updatedProfile = (event as CustomEvent<{ profileId?: string }>).detail?.profileId
    if (!updatedProfile || updatedProfile === profileId) load()
  }
  load()
  window.addEventListener('recentAppsUpdated', changed)
  return () => window.removeEventListener('recentAppsUpdated', changed)
}

/**
 * Get recently used apps from localStorage with optional pagination
 */
export function getRecentApps(profileId: Base64String): RecentApp[];
export function getRecentApps(
  profileId: Base64String,
  options?: { limit?: number; offset?: number }
): RecentApp[];
export function getRecentApps(
  profileId: Base64String,
  options?: { limit?: number; offset?: number; domainsOnly: true }
): string[];
export function getRecentApps(
  profileId: Base64String,
  options: PaginationOptions = {}
): RecentApp[] | string[] {
  if (typeof window === "undefined" || !window.localStorage) {
    return options.domainsOnly ? [] : [];
  }

  const storageData = window.localStorage.getItem(
    getRecentAppsStorageKey(profileId)
  );
  if (!storageData) {
    return options.domainsOnly ? [] : [];
  }

  let { apps } = JSON.parse(storageData) as RecentAppsStorage;
  if (!Array.isArray(apps)) {
    apps = [];
  }

  const { offset = 0, limit, domainsOnly } = options;
  const pagedApps =
    typeof limit === "number" ? apps.slice(offset, offset + limit) : apps.slice(offset);

  return domainsOnly ? pagedApps.map((a) => a.domain) : pagedApps;
}

/**
 * Fetch meta data for a single domain – name, favicon & fallback values
 */
const fetchAppData = async (domain: string): Promise<RecentApp> => {
  const formattedDomain = domain.replace(/^https?:\/\//, "");
  const result: RecentApp = {
    name: formattedDomain,
    iconImageUrl: "",
    domain: formattedDomain,
    timestamp: Date.now(),
    isPinned: false,
  };

  // Attempt favicon
  try {
    const possibleFavicon = `https://${formattedDomain}/favicon.ico`;
    if (await isImageUrl(possibleFavicon)) {
      result.iconImageUrl = possibleFavicon;
    }
  } catch {
    /* silently ignore */
  }

  // Attempt web‑app manifest
  try {
    const manifest = await parseAppManifest({ domain: formattedDomain });
    if (manifest?.name) {
      result.name = manifest.name as string;
    }
  } catch {
    /* silently ignore */
  }

  return result;
};

/**
 * Update or add an app to the recent apps list.
 *
 * **Overloads**
 * 1. `(profileId, RecentApp)` – behavior unchanged.
 * 2. `(profileId, domain)` – automatic meta-data lookup & storage.
 */
export async function updateRecentApp(profileId: string, app: RecentApp): Promise<RecentApp[]>;
export async function updateRecentApp(profileId: string, domain: string): Promise<RecentApp[]>;
export async function updateRecentApp(
  profileId: string,
  appOrDomain: RecentApp | string
): Promise<RecentApp[]> {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return [];
    }

    // Current cache
    const currentApps = getRecentApps(profileId) as RecentApp[];

    // Normalize domain for comparison purposes
    const rawDomain =
      typeof appOrDomain === "string"
        ? appOrDomain.replace(/^https?:\/\//, "")
        : appOrDomain.domain.replace(/^https?:\/\//, "");

    // Look for an existing cached entry
    const existing = currentApps.find((a) => a.domain === rawDomain);

    // Decide what to store
    let app: RecentApp;
    if (existing) {
      // Re‑use cached data but refresh timestamp and isPinned if available
      if (typeof appOrDomain === 'string') {
        app = { ...existing, timestamp: Date.now() };
      } else {
        app = { ...existing, timestamp: Date.now(), isPinned: appOrDomain.isPinned };
      }
    } else if (typeof appOrDomain === "string") {
      // Fetch fresh meta‑data
      app = await fetchAppData(rawDomain);
    } else {
      // Caller supplied a full object – ensure timestamp freshness
      app = { ...appOrDomain, timestamp: Date.now() };
    }

    // Another app may connect while metadata is being fetched. Merge with the
    // latest saved list so the first connection is not overwritten.
    const filteredApps = getRecentApps(profileId).filter((a) => a.domain !== rawDomain);

    // Insert at the top
    const updatedApps = [app, ...filteredApps];

    // Persist
    window.localStorage.setItem(
      getRecentAppsStorageKey(profileId),
      JSON.stringify({ apps: updatedApps })
    );

    return updatedApps;
  } catch (error) {
    console.error("Error updating recent app in localStorage:", error);
    return [];
  }
}

/**
 * Pins or unpins a saved app in place. Unlike updateRecentApp, it keeps the app's position and
 * "last used" time: pinning is not using the app. Returns the saved list, or [] if it failed.
 */
export function setRecentAppPinned(profileId: string, domain: string, isPinned: boolean, storage: Pick<Storage, "getItem" | "setItem"> | undefined = typeof window === "undefined" ? undefined : window.localStorage): RecentApp[] {
  try {
    if (!storage) return [];
    const key = getRecentAppsStorageKey(profileId);
    const raw = storage.getItem(key);
    const apps: RecentApp[] = raw ? (JSON.parse(raw) as RecentAppsStorage).apps ?? [] : [];
    const bare = domain.replace(/^https?:\/\//, "");
    if (!apps.some(app => app.domain === bare)) return [];
    const updated = apps.map(app => (app.domain === bare ? { ...app, isPinned } : app));
    storage.setItem(key, JSON.stringify({ apps: updated }));
    return updated;
  } catch (error) {
    console.error("Error pinning recent app in localStorage:", error);
    return [];
  }
}

/**
 * Drops apps from the saved Connected list (after their access was taken back). An app that
 * asks the wallet for something again is added back by updateRecentApp. Returns the saved list,
 * or null if it couldn't be written.
 */
export function removeRecentApps(profileId: string, domains: string[], storage: Pick<Storage, "getItem" | "setItem"> | undefined = typeof window === "undefined" ? undefined : window.localStorage): RecentApp[] | null {
  try {
    if (!storage) return null;
    const key = getRecentAppsStorageKey(profileId);
    const raw = storage.getItem(key);
    const apps: RecentApp[] = raw ? (JSON.parse(raw) as RecentAppsStorage).apps ?? [] : [];
    const gone = new Set(domains.map(domain => domain.replace(/^https?:\/\//, "")));
    const kept = apps.filter(app => !gone.has(app.domain));
    storage.setItem(key, JSON.stringify({ apps: kept }));
    return kept;
  } catch (error) {
    console.error("Error removing recent apps from localStorage:", error);
    return null;
  }
}

/**
 * Utility to resolve an array of domains in parallel (kept for existing callers)
 */
export const resolveAppDataFromDomain = async ({
  appDomains,
}: {
  appDomains: string[];
}): Promise<RecentApp[]> => {
  const dataPromises = appDomains.map((domain) => fetchAppData(domain.replace(/^https?:\/\//, "")));
  return Promise.all(dataPromises);
};
