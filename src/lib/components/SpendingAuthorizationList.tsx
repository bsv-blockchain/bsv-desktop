import {
  Dialog, DialogTitle, DialogContent, DialogContentText,
  DialogActions, Button, Typography, LinearProgress,
  Grid, Box, CircularProgress,
  TextField, InputAdornment
} from '@mui/material';
import { FC, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from '../utils/toast'
import AmountDisplay from './AmountDisplay';
import { WalletContext } from '../WalletContext';
import { PermissionToken } from '@bsv/wallet-toolbox-client';
import { createServices } from '../services/createServices';
// NOTE: rely on the same exchange-rate provider used by AmountDisplay
import { useAmountUnit } from './AmountInput';
import AppLogo from './AppLogo';
import { EmptyState } from './art/EmptyState';
import { SkeletonBlock, SkeletonRegion } from './Skeleton';
import { PermissionsArt } from './art/PermissionsArt';
import { spendingProgress } from '../utils/spendingProgress';
import { useTranslation } from 'react-i18next';
import { usePageCommands, type Command } from './shell/commands';
import { RemoveCircleOutlineIcon } from './icons';

type Props = {
  app: string;
  limit?: number;
  onEmptyList?: () => void;
};

/** Local in-memory cache keyed by `app` */
const SPENDING_CACHE = new Map<string, { auth: PermissionToken | null; spent: number }>();

export const SpendingAuthorizationList: FC<Props> = ({
  app,
  limit = 5,
  onEmptyList = () => { },
}) => {
  const { t } = useTranslation();
  const { managers, spendingRequests, activeProfile } = useContext(WalletContext);
  const idBase = useId();
  const spendingLabelId = `${idBase}-spending`;
  const dialogTitleId = `${idBase}-revoke-title`;
  const dialogBodyId = `${idBase}-revoke-body`;

  // --------------------------------------------------------------------------
  //   STATE
  // --------------------------------------------------------------------------
  const [authorization, setAuthorization] = useState<PermissionToken | null>(null);
  const [currentSpending, setCurrentSpending] = useState(0);
  const [authorizedAmount, setAuthorizedAmount] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState<{ revoke?: boolean; list?: boolean; create?: boolean; waitingForAuth?: boolean; renewLimit?: boolean }>({ list: true });
  const [isEditingLimit, setIsEditingLimit] = useState(false);
  const [tempLimit, setTempLimit] = useState<string>('');
  const [originalLimit, setOriginalLimit] = useState<string>('');

  // --------------------------------------------------------------------------
  //   CURRENCY / UNITS (shared with every other amount input in the app)
  // --------------------------------------------------------------------------
  const {
    unit,
    unitLabel,
    adornmentLabel,
    step: inputStep,
    ratesReady: fiatRatesReady,
    satsToInput,
    inputToSats
  } = useAmountUnit();

  const inputPlaceholder =
    unit.kind === 'sats' ? t('spending_auth_list_placeholder_sats')
    : unit.kind === 'bsv' ? t('spending_auth_list_placeholder_bsv')
    : t('spending_auth_list_placeholder_fiat', { code: unit.code });

  // --------------------------------------------------------------------------
  //   MISC
  // --------------------------------------------------------------------------
  const cacheKey = app + activeProfile.id;
  const services = useMemo(() => createServices('main'), []); // keep if other code relies on this instantiation
  const prevRqRef = useRef<number>(spendingRequests.length);

  // --------------------------------------------------------------------------
  //   HELPERS
  // --------------------------------------------------------------------------
  const refreshAuthorizations = useCallback(async () => {
    // Show the cached figure straight away, then query again: spends the app
    // made without a prompt never clear the cache, so it can be stale.
    // Skip cache when waiting for authorization to ensure we fetch fresh data
    const showedCache = !busy.waitingForAuth && !busy.renewLimit && SPENDING_CACHE.has(cacheKey);
    if (showedCache) {
      const { auth, spent } = SPENDING_CACHE.get(cacheKey)!;
      setAuthorization(auth);
      setCurrentSpending(spent);
      setAuthorizedAmount(auth?.authorizedAmount ?? 0);
      setBusy(b => ({ ...b, list: false }));
    }

    try {
      const auths = await managers.permissionsManager.listSpendingAuthorizations({ originator: app });
      if (!auths?.length) {
        if (!busy.waitingForAuth && !busy.renewLimit) {
          setAuthorization(null);
          setCurrentSpending(0);
          setAuthorizedAmount(0);
          SPENDING_CACHE.delete(cacheKey);
          onEmptyList();
        }
      } else {
        const auth = auths[0];
        const spent = await managers.permissionsManager.querySpentSince(auth);
        setAuthorization(auth);
        setCurrentSpending(spent);
        setAuthorizedAmount(auth.authorizedAmount);
        SPENDING_CACHE.set(cacheKey, { auth, spent });
      }
    } catch {
      // Keep a cached authorization on screen if only the refresh failed
      if (!busy.waitingForAuth && !busy.renewLimit && !showedCache) {
        onEmptyList();
      }
    } finally {
      setBusy(b => ({ ...b, list: false }));
    }
  }, [app, cacheKey, managers.permissionsManager, onEmptyList, busy.waitingForAuth, busy.renewLimit]);

  // --------------------------------------------------------------------------
  //   MUTATIONS
  // --------------------------------------------------------------------------
  const createSpendingAuthorization = async (limitValue: number) => {
    setBusy(b => ({ ...b, create: true }));
    try {
      const sats = inputToSats(limitValue);
      if (Number.isNaN(sats)) {
        throw new Error("There's no exchange rate for this currency right now. Try again later.");
      }
      await managers.permissionsManager.ensureSpendingAuthorization({
        originator: app,
        satoshis: sats,
        reason: 'Create a spending limit',
        seekPermission: true,
      });
      setBusy(b => ({ ...b, create: false, waitingForAuth: true }));
      await new Promise(res => setTimeout(res, 6000));
      SPENDING_CACHE.delete(cacheKey);
      await refreshAuthorizations();
      setIsEditingLimit(false);
    } catch (e: unknown) {
      console.error('[SpendingAuthorizationList] Create failed:', e);
      toast.error(t('spending_auth_list_create_error'));
    } finally {
      setBusy(b => ({ ...b, create: false, waitingForAuth: false }));
    }
  };

  const revokeAndSetNewLimit = async (limitValue: number) => {
    if (!authorization) return;
    setBusy(b => ({ ...b, renewLimit: true }));
    try {
      await managers.permissionsManager.revokePermission(authorization);
      SPENDING_CACHE.delete(cacheKey);
      await refreshAuthorizations();
      await new Promise(res => setTimeout(res, 2000));
      await createSpendingAuthorization(limitValue);
    } catch (e: unknown) {
      console.error('[SpendingAuthorizationList] Update failed:', e);
      toast.error(t('spending_auth_list_update_error'));
    } finally {
      setBusy(b => ({ ...b, renewLimit: false }));
      setIsEditingLimit(false);
    }
  };

  const updateSpendingAuthorization = async (auth: PermissionToken) => {
    setBusy(b => ({ ...b, renewLimit: true }));
    const newLimit = parseFloat(tempLimit);

    // Compare using SAME unit as the input field
    const currentLimitInInputUnits = satsToInput(authorizedAmount);

    if (newLimit < currentLimitInInputUnits) {
      await revokeAndSetNewLimit(newLimit);
      return;
    }
    try {
      const sats = inputToSats(newLimit);
      if (Number.isNaN(sats)) {
        throw new Error("There's no exchange rate for this currency right now. Try again later.");
      }
      await managers.permissionsManager.ensureSpendingAuthorization({
        originator: app,
        satoshis: sats,
        reason: 'Increase spending limit',
        seekPermission: true,
      });
      await new Promise(res => setTimeout(res, 2300));
      SPENDING_CACHE.delete(cacheKey);
      await refreshAuthorizations();
      setIsEditingLimit(false);
    } catch (e: unknown) {
      console.error('[SpendingAuthorizationList] Increase failed:', e);
      toast.error(t('spending_auth_list_increase_error'));
    } finally {
      setBusy(b => ({ ...b, renewLimit: false }));
    }
  };

  const handleConfirmRevoke = async () => {
    if (!authorization) return;
    setBusy(b => ({ ...b, revoke: true }));
    try {
      await managers.permissionsManager.revokePermission(authorization);
      setDialogOpen(false);
      SPENDING_CACHE.delete(cacheKey);
      await refreshAuthorizations();
    } catch (e: unknown) {
      console.error('[SpendingAuthorizationList] Revoke failed:', e);
      toast.error(t('spending_auth_list_revoke_error'));
    } finally {
      setBusy(b => ({ ...b, revoke: false }));
    }
  };

  // --------------------------------------------------------------------------
  //   EFFECTS
  // --------------------------------------------------------------------------
  useEffect(() => { refreshAuthorizations(); }, [refreshAuthorizations]);

  // Refresh once when the queue transitions from non-empty → empty.
  useEffect(() => {
    if (prevRqRef.current > 0 && spendingRequests.length === 0) {
      setTimeout(() => {
        SPENDING_CACHE.delete(cacheKey);
        refreshAuthorizations();
      }, 500);
    }
    prevRqRef.current = spendingRequests.length;
  }, [spendingRequests, cacheKey, refreshAuthorizations]);

  // From the ⌘K palette: Revoke… opens the confirmation below (it never revokes by itself).
  usePageCommands(`spending-${idBase}`, authorization && !busy.list ? [
    { id: `spending.revoke.${idBase}`, title: t('cmd_spending_revoke', { name: app }), section: 'page', icon: RemoveCircleOutlineIcon, keywords: ['spending limit', 'remove'], perform: () => setDialogOpen(true) } satisfies Command,
  ] : [], [t, app, !!authorization, busy.list]);

  // --------------------------------------------------------------------------
  //   RENDER
  // --------------------------------------------------------------------------
  // First load only: the limit's shapes where they will land (a cached limit shows at once).
  if (busy.list) {
    return (
      <SkeletonRegion label={t('spending_auth_list_loading')}>
        <SkeletonBlock width={260} height={26} sx={{ mb: 2 }} />
        <SkeletonBlock width={220} height={40} radius={4} sx={{ mb: 3 }} />
        <SkeletonBlock width={140} height={12} sx={{ mb: 1.5 }} />
        <SkeletonBlock height={8} radius={4} sx={{ mb: 1 }} />
        <Box aria-hidden="true" display="flex" justifyContent="space-between">
          <SkeletonBlock width={90} height={12} />
          <SkeletonBlock width={90} height={12} />
        </Box>
      </SkeletonRegion>
    );
  }

  return (
    <>
      {/* revoke-confirmation dialog */}
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} aria-labelledby={dialogTitleId} aria-describedby={dialogBodyId}>
        <DialogTitle id={dialogTitleId}>{t('spending_auth_list_revoke_dialog_title')}</DialogTitle>
        <DialogContent>
          <DialogContentText id={dialogBodyId}>{t('spending_auth_list_revoke_dialog_body')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={busy.revoke}>{t('spending_auth_list_cancel')}</Button>
          <Button onClick={handleConfirmRevoke} disabled={busy.revoke} color="error">
            {busy.revoke ? (<><CircularProgress size={16} sx={{ mr: 1 }} color="inherit" aria-hidden />{t('spending_auth_list_revoking')}</>) : t('spending_auth_list_revoke')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* authorised state ---------------------------------------------------- */}
      {(authorization || busy.renewLimit) ? (
        <Box>
          {busy.renewLimit ? (
            <Box textAlign="center" pt={6} role="status">
              <Box p={3} display="flex" justifyContent="center" alignItems="center"><AppLogo rotate size={50} /></Box>
              <Typography variant="body1" sx={{ mt: 2 }}>{t('spending_auth_list_updating')}</Typography>
            </Box>
          ) : (
            <>
              <Typography variant="h4" component="h2" sx={{ mb: 2, fontVariantNumeric: 'tabular-nums' }}>
                {t('spending_auth_list_monthly_limit')}{' '}
                <AmountDisplay showFiatAsInteger>
                  {authorization.authorizedAmount}
                </AmountDisplay>
              </Typography>

              {/* Current monthly spending limit section */}
              <Box mb={3}>
                <Box display="flex" alignItems="center" gap={2}>
                  <TextField
                  value={isEditingLimit ? tempLimit : ''}
                  onChange={(e) => {
                    if (!isEditingLimit) {
                      setIsEditingLimit(true);
                      setOriginalLimit('');           // baseline for cancel check
                    }
                    setTempLimit(e.target.value);     // don't prefill with current limit
                  }}
                  onFocus={() => {
                    if (!isEditingLimit) {
                      setIsEditingLimit(true);
                      setTempLimit('');               // leave empty on focus
                      setOriginalLimit('');           // so blur-without-change cancels cleanly
                    }
                  }}
                  onBlur={() => {
                    if (isEditingLimit && tempLimit === originalLimit) {
                      // user didn't type anything — cancel edit & reset
                      setIsEditingLimit(false);
                      setTempLimit('');
                      setOriginalLimit('');
                    }
                  }}
                  placeholder={
                    isEditingLimit
                      ? ''
                      : t('spending_auth_list_new_limit_placeholder', {
                          unit: unitLabel
                        })
                  }
                  size="small"
                  type={isEditingLimit ? 'number' : 'text'}
                  // The placeholder clears on focus, so the field needs a real name (1.3.1, 3.3.2, 4.1.2).
                  inputProps={{
                    'aria-label': t('spending_auth_list_new_limit_placeholder', { unit: unitLabel }),
                    ...(isEditingLimit ? { min: 0, step: inputStep } : {})
                  }}
                  InputProps={
                    isEditingLimit
                      ? { startAdornment: <InputAdornment position="start">
                          {adornmentLabel}
                        </InputAdornment> }
                      : undefined
                  }
                  sx={{
                    width: 220,
                    maxWidth: '100%',
                    '& input': { cursor: isEditingLimit ? 'text' : 'pointer' },
                    '& input[type=number]': { MozAppearance: 'textfield' },
                    '& input[type=number]::-webkit-outer-spin-button': { WebkitAppearance: 'none', margin: 0 },
                    '& input[type=number]::-webkit-inner-spin-button': { WebkitAppearance: 'none', margin: 0 }
                  }}
                />
                  {isEditingLimit && tempLimit !== originalLimit && (
                    <Button
                      onClick={() => { updateSpendingAuthorization(authorization!) }}
                      disabled={busy.renewLimit || !tempLimit || (unit.kind === 'fiat' && !fiatRatesReady)}
                      size="small"
                      variant="contained"
                      sx={{
                        boxShadow: 3,
                        '&:hover': { boxShadow: 6 },
                        '&:active': { boxShadow: 1 }
                      }}
                    >
                      {busy.renewLimit ? (<><CircularProgress size={16} sx={{ mr: 1 }} color="inherit" aria-hidden />{t('spending_auth_list_updating_short')}</>) : t('spending_auth_list_submit')}
                    </Button>
                  )}
                </Box>
              </Box>

              {/* Current spending progress section */}
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 1 }} id={spendingLabelId}>{t('spending_auth_list_current_spending')}</Typography>
                <LinearProgress
                  aria-labelledby={spendingLabelId}
                  variant="determinate"
                  value={spendingProgress(currentSpending, authorization.authorizedAmount).percent}
                  sx={{ height: 8, borderRadius: 4, mb: 1 }}
                />
                <Box display="flex" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  <Typography variant="body2" color="text.secondary">
                    <AmountDisplay showFiatAsInteger>{spendingProgress(currentSpending, authorization.authorizedAmount).spent}</AmountDisplay> {t('spending_auth_list_spent')}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    <AmountDisplay showFiatAsInteger>{authorization.authorizedAmount}</AmountDisplay> {t('spending_auth_list_limit_label')}
                  </Typography>
                </Box>
              </Box>

              <Box mt={3} textAlign="center">
                <Button
                  variant="outlined"
                  color="error"
                  onClick={() => setDialogOpen(true)}
                  size="small"
                  aria-label={t('a11y_spending_revoke_for', { name: app })}
                >
                  {t('spending_auth_list_revoke')}
                </Button>
              </Box>
            </>
          )}
        </Box>
      ) : (
        /* unauthorised state -------------------------------------------------- */
        <Box textAlign="center" pt={busy.waitingForAuth ? 6 : 0}>
          {busy.waitingForAuth ? (
            <Box role="status">
              <Box p={3} display="flex" justifyContent="center" alignItems="center"><AppLogo rotate size={50} /></Box>
              <Typography variant="body1" sx={{ mt: 2 }}>{t('spending_auth_list_setting_up')}</Typography>
            </Box>
          ) : (
            <>
              {/* No spending limit yet: a row like "Pay automatically" above it, what it means on the
                  left and the amount to allow on the right. */}
              <Box component="section" aria-labelledby="spending-limit-title" sx={{ textAlign: 'left', p: { xs: 2, sm: 2.5 }, borderRadius: 4, bgcolor: 'background.paper',
                display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' }, gap: 2 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography id="spending-limit-title" variant="subtitle2" component="h2">{t('spending_row_title')}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, textWrap: 'pretty' }}>{t('spending_row_none')}</Typography>
                </Box>
              {/* The amount and Save limit as one control: the field's square right edge meets the button. */}
              <Box display="flex" alignItems="stretch" sx={{ flexShrink: 0, width: { xs: '100%', sm: 'auto' } }}>
                <TextField
                  value={isEditingLimit ? tempLimit : ''}
                  onChange={(e) => {
                    if (!isEditingLimit) {
                      setIsEditingLimit(true);
                      setTempLimit(e.target.value);
                      setOriginalLimit('');
                    } else {
                      setTempLimit(e.target.value);
                    }
                  }}
                  onFocus={() => {
                    if (!isEditingLimit) {
                      setIsEditingLimit(true);
                      setTempLimit('');
                      setOriginalLimit('');
                    }
                  }}
                  placeholder={inputPlaceholder}
                  size="small"
                  type="number"
                  inputProps={{ min: 0, step: inputStep, 'aria-label': inputPlaceholder }}
                  InputProps={{
                    startAdornment: <InputAdornment position="start">{adornmentLabel}</InputAdornment>
                  }}
                  sx={{
                    width: { xs: '100%', sm: 200 },
                    flex: { xs: 1, sm: '0 0 auto' },
                    maxWidth: '100%',
                    // Joined to Save limit: square on the right, where the button meets it.
                    '& .MuiOutlinedInput-root': { borderTopRightRadius: 0, borderBottomRightRadius: 0, height: '100%' },
                    '& .MuiOutlinedInput-notchedOutline': { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
                    '& input[type=number]': { MozAppearance: 'textfield' },
                    '& input[type=number]::-webkit-outer-spin-button': { WebkitAppearance: 'none', margin: 0 },
                    '& input[type=number]::-webkit-inner-spin-button': { WebkitAppearance: 'none', margin: 0 }
                  }}
                />
                <Button
                    variant="contained"
                    onClick={() => createSpendingAuthorization(parseFloat(tempLimit))}
                    disabled={busy.create || busy.waitingForAuth || !tempLimit || (unit.kind === 'fiat' && !fiatRatesReady)}
                    disableElevation
                    sx={{ borderRadius: '0 10px 10px 0', px: 2.5, fontWeight: 600, flexShrink: 0, minHeight: 40, boxShadow: 'none' }}
                  >
                    {busy.create ? (<><CircularProgress size={16} sx={{ mr: 1 }} color="inherit" aria-hidden />{t('spending_auth_list_creating')}</>) : t('spending_auth_list_submit')}
                  </Button>
              </Box>
              </Box>
            </>
          )}
        </Box>
      )}
    </>
  );
};

export default SpendingAuthorizationList;
