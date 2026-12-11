import { FC } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography, Button, Box } from '@mui/material';
import Action from './Action';
import { WalletAction } from '@bsv/sdk';
import { SkeletonList, SkeletonRegion } from './Skeleton';
import { EmptyState } from './art/EmptyState';
import { ActivityArt } from './art/ActivityArt';
import { ROVING_LIST_SX, useRovingList } from '../pages/Dashboard/useRovingList';

// Import the TransformedWalletAction interface
interface TransformedWalletAction extends WalletAction {
  amount: number;
  fees?: number;
}

interface RecentActionsProps {
  loading: boolean;
  appActions: TransformedWalletAction[];
  displayLimit: number;
  setDisplayLimit: (limit: number) => void;
  setRefresh: (refresh: boolean) => void;
  allActionsShown?: boolean;
}

const RecentActions: FC<RecentActionsProps> = ({
  loading,
  appActions,
  displayLimit,
  setDisplayLimit,
  setRefresh,
  allActionsShown = false,
}) => {
  const { t } = useTranslation();
  // One Tab stop for the list; Up and Down move between actions, Enter opens or closes one.
  const rows = useRovingList(appActions?.length ?? 0, { manageInner: true });

  return (
    <Box sx={{ pt: 3 }}>
      <Typography
        variant="h3"
        color="textPrimary"
        sx={{ mb: 1.5 }}
      >
        {t('recent_actions_title')}
      </Typography>
    {appActions?.length ? (
      <Box {...rows.containerProps} sx={ROVING_LIST_SX}>{[...appActions] // copy so we don't mutate state/props
        .reverse()
        .map((action, idx) => {
          const actionToDisplay = {
            txid: action.txid,
            description: action.description,
            amount: String(action.amount),
            inputs: action.inputs,
            outputs: action.outputs,
            fees: action.fees != null ? String(action.fees) : undefined,
          }
          const key = action.txid ?? `action-${idx}`
          return <Box key={key} {...rows.itemProps(idx)} aria-label={action.description || undefined} sx={{ borderRadius: 1 }}><Action {...actionToDisplay} /></Box>
        })}</Box>
    ) : (
      !loading && (
        <EmptyState compact art={<ActivityArt scale={0.7} />} title={t('recent_actions_no_actions_yet')} headingComponent="h4" />
      )
    )}
      {/* The first load draws rows in waiting; loading more adds a few under the rows already shown. */}
      {loading && <SkeletonRegion label={t('a11y_home_loading_activity')}><SkeletonList count={appActions?.length ? 2 : 4} icon={false} /></SkeletonRegion>}
      {appActions && appActions.length !== 0 && (
        <Box sx={{ pt: 2, textAlign: 'center' }}>
          {allActionsShown ? (
            <></>
          ) : (
            <Button
              onClick={() => {
                // Note: Consider taking into account max number of transactions available
                setDisplayLimit(displayLimit + 10);
                setRefresh(true);
              }}
            >
              {t('recent_actions_view_more')}
            </Button>
          )}
        </Box>
      )}
    </Box>
  );
};

export default RecentActions;
