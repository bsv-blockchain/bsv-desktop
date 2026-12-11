import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  Typography,
  Button,
  ListSubheader,
  Box,
} from '@mui/material'
import BasketChip from './BasketChip'
import CertificateAccessList from './CertificateAccessList'
import ProtocolPermissionList from './ProtocolPermissionList'
import { History } from 'history'
import { WalletContext } from '../WalletContext'
import { EmptyState } from './art/EmptyState'
import { PermissionsArt } from './art/PermissionsArt'
import { SkeletonBlock, SkeletonRegion } from './Skeleton'
import { ROVING_LIST_SX, useRovingList } from '../pages/Dashboard/useRovingList'

/* ------------------------------------------------------------------ */
/*  Type helpers                                                      */
/* ------------------------------------------------------------------ */

interface ActionOutput {
  basket?: string
}

interface Action {
  outputs?: ActionOutput[]
}

interface AccessAtAGlanceProps {
  originator: string
  loading: boolean
  setRefresh: React.Dispatch<React.SetStateAction<boolean>>
  history: History
}

/* ------------------------------------------------------------------ */
/*  Caching utilities                                                 */
/* ------------------------------------------------------------------ */

interface BasketAccessCache {
  data: string[]
  timestamp: number
  originator: string
}

const CACHE_KEY_PREFIX = 'basket_access_cache_'
const CACHE_EXPIRY_MS = 5 * 60 * 1000 // 5 minutes

const getCacheKey = (originator: string) => `${CACHE_KEY_PREFIX}${originator}`

const getCachedBasketAccess = (originator: string): string[] | null => {
  try {
    const cached = localStorage.getItem(getCacheKey(originator))
    if (!cached) return null

    const parsedCache: BasketAccessCache = JSON.parse(cached)
    const now = Date.now()

    // Check if cache is expired
    if (now - parsedCache.timestamp > CACHE_EXPIRY_MS) {
      localStorage.removeItem(getCacheKey(originator))
      return null
    }

    // Verify originator matches (extra safety)
    if (parsedCache.originator !== originator) {
      localStorage.removeItem(getCacheKey(originator))
      return null
    }

    return parsedCache.data
  } catch (error) {
    console.warn('Error reading basket access cache:', error)
    return null
  }
}

const setCachedBasketAccess = (originator: string, data: string[]) => {
  try {
    const cacheData: BasketAccessCache = {
      data,
      timestamp: Date.now(),
      originator
    }
    localStorage.setItem(getCacheKey(originator), JSON.stringify(cacheData))
  } catch (error) {
    console.warn('Error saving basket access cache:', error)
  }
}

/* ------------------------------------------------------------------ */
/*  Component                                                         */
/* ------------------------------------------------------------------ */

const AccessAtAGlance: React.FC<AccessAtAGlanceProps> = ({
  originator,
  loading,
  setRefresh,
  history,
}) => {
  const { t } = useTranslation()

  /* ------------- Context / state ---------------------------------- */
  const { managers, adminOriginator } = useContext(WalletContext)
  const permissionsManager = managers.permissionsManager

  const [recentBasketAccess, setRecentBasketAccess] = useState<string[]>([])
  const [protocolIsEmpty, setProtocolIsEmpty] = useState(false)
  const [certificateIsEmpty, setCertificateIsEmpty] = useState(false)
  const [isLoadingBaskets, setIsLoadingBaskets] = useState(false)
  // The recent baskets are one Tab stop; Up and Down move between them.
  const basketRows = useRovingList(recentBasketAccess.length, { manageInner: true })

  /* ------------- Helpers ------------------------------------------ */

  /** Process actions in small chunks to keep the main thread responsive */
  const processActionsInChunks = useCallback(
    async (actions: Action[], signal: AbortSignal) => {
      const baskets = new Set<string>()
      const chunkSize = 5

      for (let i = 0; i < actions.length && !signal.aborted; i += chunkSize) {
        const chunk = actions.slice(i, i + chunkSize)

        chunk.forEach(action => {
          action.outputs?.forEach(output => {
            if (output.basket && output.basket !== 'default')
              baskets.add(output.basket)
          })
        })

        // Yield back to the event loop after each chunk
        if (i + chunkSize < actions.length)
          await new Promise(r => setTimeout(r, 0))
      }

      return Array.from(baskets)
    },
    [],
  )

  /* ------------- Effect: load cached data immediately ------------- */
  useEffect(() => {
    if (!originator) return

    // Load cached data immediately for instant feedback
    const cachedData = getCachedBasketAccess(originator)
    if (cachedData) {
      setRecentBasketAccess(cachedData)
    }
  }, [originator])

  /* ------------- Effect: load fresh basket access ----------------- */
  useEffect(() => {
    if (!originator) return

    const controller = new AbortController()

    // Use setTimeout to yield control back to main thread immediately
    setTimeout(async () => {
      if (controller.signal.aborted) return

      setIsLoadingBaskets(true)

      try {
        const { actions } = await permissionsManager.listActions(
          {
            labels: [`admin originator ${originator}`],
            labelQueryMode: 'any',
            includeOutputs: true,
          },
          adminOriginator
        )

        const filteredResults = await processActionsInChunks(
          actions,
          controller.signal
        )

        if (!controller.signal.aborted) {
          setRecentBasketAccess(filteredResults)
          // Cache the fresh data
          setCachedBasketAccess(originator, filteredResults)
        }
      } catch (err: unknown) {
        if ((err as Error).name !== 'AbortError')
          console.error('Error loading basket access:', err)
      } finally {
        if (!controller.signal.aborted) setIsLoadingBaskets(false)
      }
    }, 0)

    return () => controller.abort()
  }, [originator, adminOriginator, permissionsManager, processActionsInChunks])

  /* ------------- Memo: path for manage-app link ------------------- */
  const manageAppPath = useMemo(
    () => `/dashboard/manage-app/${encodeURIComponent(originator)}`,
    [originator],
  )

  /* ------------- Render ------------------------------------------- */

  return (
    <div style={{ paddingTop: '1em' }}>
      {/* Sits under the App page's h1, so it's an h2 styled as before (1.3.1). */}
      <Typography
        variant="h4"
        component="h2"
        color="textPrimary"
        sx={{ mb: 1.5 }}
      >
        {t('access_at_a_glance_title')}
      </Typography>

      {/* ---------------------- Basket + Protocol list ---------------- */}
      {/* A plain region, not a <ul>: its children are chips and nested lists,
          not list items (1.3.1). */}
      <Box
        sx={{
          bgcolor: 'background.paper',
          borderRadius: '0.25em',
          p: 2.5,
          minHeight: '13em',
          position: 'relative',
        }}
      >
        {/* First load only: a refresh keeps the baskets already shown. */}
        {isLoadingBaskets && recentBasketAccess.length === 0 && (
          <SkeletonRegion label={t('access_at_a_glance_loading_baskets')} sx={{ px: 2, py: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <SkeletonBlock width={160} height={12} />
            <SkeletonBlock width={180} height={32} radius={16} />
          </SkeletonRegion>
        )}
        {recentBasketAccess.length !== 0 && (
          <>
            <ListSubheader component="h3">{t('access_at_a_glance_most_recent_basket')}</ListSubheader>
            <Box role="list" {...basketRows.containerProps} sx={ROVING_LIST_SX}>
              {recentBasketAccess.map((basket, index) => (
                <Box role="listitem" key={basket} {...basketRows.itemProps(index)} aria-label={basket}>
                  <BasketChip basketId={basket} clickable />
                </Box>
              ))}
            </Box>
          </>
        )}

        <ProtocolPermissionList
          app={originator}
          limit={1}
          canRevoke={false}
          clickable
          displayCount={false}
          listHeaderTitle={t('access_at_a_glance_most_recent_protocol')}
          onEmptyList={() => setProtocolIsEmpty(true)}
        />
      </Box>

      {/* ---------------------- Certificate list ---------------------- */}
      <Box
        sx={{
          bgcolor: 'background.paper',
          borderRadius: '0.25em',
          minHeight: '13em',
        }}
      >
        <CertificateAccessList
          app={originator}
          itemsDisplayed="certificates"
          counterparty=""
          limit={1}
          type="certificate"
          canRevoke={false}
          displayCount={false}
          listHeaderTitle={t('access_at_a_glance_most_recent_certificate')}
          onEmptyList={() => setCertificateIsEmpty(true)}
        />


        {!isLoadingBaskets &&
          recentBasketAccess.length === 0 &&
          certificateIsEmpty &&
          protocolIsEmpty && (
            <EmptyState compact art={<PermissionsArt scale={0.7} />} title={t('access_at_a_glance_no_recent_access')} headingComponent="h3" />
          )}
      </Box>

      {/* ---------------------- Manage app button --------------------- */}
      <Box textAlign="center" sx={{ p: '1em' }}>
        <Button
          onClick={() => history.push({ pathname: manageAppPath })}
          // The selected state is shown by colour; expose it too (1.4.1, 4.1.2).
          aria-current={history.location.pathname === manageAppPath ? 'page' : undefined}
          sx={{
            backgroundColor:
              history.location.pathname === manageAppPath
                ? 'action.selected'
                : 'inherit',
          }}
        >
          {t('access_at_a_glance_manage_app')}
        </Button>
      </Box>
    </div>
  )
}

export default AccessAtAGlance
