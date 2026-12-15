/* eslint-disable react/prop-types */
import React, { useId, useState, FC } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Typography,
  IconButton,
  Snackbar,
  Alert,
  Divider,
  Paper,
  Box,
  Tooltip,
  useTheme,
} from '@mui/material';
import Grid from '@mui/material/Grid';
import { makeStyles } from '@mui/styles';
import { Theme } from '@mui/material/styles';

import AmountDisplay from './AmountDisplay';
import { WalletActionInput, WalletActionOutput } from '@bsv/sdk';
import { ArrowDownIcon, ArrowUpIcon, CheckmarkIcon, ChevronDownIcon, CopyOutlineIcon, InformationCircleOutlineIcon } from './icons'
import { toastCopied } from '../utils/toast'

// Colours come from the theme tokens so both modes stay readable (WCAG 1.4.3, 1.4.11).
const useStyles = makeStyles((theme: Theme) => ({
  // Transaction IDs: the theme's footnote size in its monospace face.
  txid: {
    fontSize: theme.typography.caption.fontSize,
    lineHeight: theme.typography.caption.lineHeight,
    fontFamily: theme.fonts.mono,
    display: 'block',
    fontVariantNumeric: 'tabular-nums',
    userSelect: 'all',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    wordBreak: 'break-all',
  },
  txidText: {
    color: theme.palette.text.primary,
  },
  txidContainer: {
    backgroundColor: theme.tokens.surfaceSunken,
    borderRadius: '4px',
    padding: '12px 16px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  sectionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '12px',
  },
  detailCard: {
    padding: '16px',
    marginBottom: '16px',
    backgroundColor: theme.tokens.fillTertiary,
    borderRadius: '18px',
    '&:hover': {
      backgroundColor: theme.tokens.fillSecondary,
    },
  },
  amountChip: {
    padding: '4px 8px',
    borderRadius: '4px',
    backgroundColor: theme.tokens.fill,
    display: 'inline-block',
  },
  divider: {
    margin: '24px 0',
  },
  infoIcon: {
    // Icon size, not text.
    fontSize: '1rem',
    color: theme.palette.text.secondary,
  },
}), {
  name: 'RecentActions',
});

interface ActionProps {
  txid: string;
  description: string;
  amount: string | number;
  inputs: WalletActionInput[];
  outputs: WalletActionOutput[];
  fees?: string | number;
  onClick?: () => void;
  isExpanded?: boolean;
}

const Action: FC<ActionProps> = ({
  txid,
  description,
  amount,
  inputs,
  outputs,
  fees,
  onClick,
  isExpanded,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<boolean>(isExpanded || false);
  const [copied, setCopied] = useState<boolean>(false);
  const theme = useTheme();
  const classes = useStyles();
  const uid = useId();

  // Incoming amounts are green; the +/- sign carries the meaning, not the colour (WCAG 1.4.1).
  const determineAmountColor = (amount: string | number): string => {
    const amountAsString = amount.toString()[0];
    if (amountAsString !== '-' && !isNaN(Number(amountAsString))) {
      return theme.palette.success.main;
    }
    return theme.palette.text.primary;
  };

  const handleExpand = () => {
    if (isExpanded !== undefined) {
      setExpanded(isExpanded);
    } else {
      setExpanded(!expanded);
    }
    if (onClick) {
      onClick();
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(txid).then(() => toastCopied(true, t), () => toastCopied(false, t));
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  const splitString = (str: string, length: number): [string, string] => {
    if (str === undefined || str === null) {
      str = '';
    }
    const firstLine = str.slice(0, length);
    const secondLine = str.slice(length);
    return [firstLine, secondLine];
  };

  const [firstLine, secondLine] = splitString(txid, 32);

  const totalInputAmount = inputs?.reduce((sum, input) => sum + Number(input.sourceSatoshis), 0) || 0;
  const totalOutputAmount = outputs?.reduce((sum, output) => sum + Number(output.satoshis), 0) || 0;

  return (
    <Accordion expanded={expanded} onChange={handleExpand}>
      <AccordionSummary
        sx={{ boxShadow: theme.shadows[2] }}
        expandIcon={<ChevronDownIcon />}
        aria-controls={`${uid}-content`}
        id={`${uid}-header`}
      >
        <Grid container direction="column">
          <Grid>
            <Typography
              variant="h5"
              component="span"
              sx={{ display: 'block', color: 'text.primary', wordBreak: 'break-all' }}
            >
              {description}
            </Typography>
          </Grid>
          <Grid>
            <Grid container justifyContent="space-between">
              <Grid>
                <Typography variant="h6" component="span" sx={{ display: 'block', color: determineAmountColor(amount) }}>
                  <AmountDisplay showPlus>{amount}</AmountDisplay>
                </Typography>
              </Grid>
            </Grid>
          </Grid>
        </Grid>
      </AccordionSummary>
      <AccordionDetails>
        <Box sx={{ width: '100%' }}>
          {/* Transaction ID Section */}
          <Paper elevation={0} className={classes.detailCard}>
            <div className={classes.sectionTitle}>
              <Typography variant="h6">{t('action_transaction_id')}</Typography>
              {/* A button so keyboard users can reach the tooltip (WCAG 2.1.1, 1.4.13). */}
              <Tooltip title={t('action_transaction_id_tooltip')}>
                <IconButton size="small" aria-label={t('action_transaction_id_tooltip')} sx={{ p: 0.5 }}>
                  <InformationCircleOutlineIcon className={classes.infoIcon} />
                </IconButton>
              </Tooltip>
            </div>
            <div className={classes.txidContainer}>
              <Box sx={{ flex: 1, overflow: 'hidden' }}>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <pre style={{
                    margin: 0,
                    overflow: 'visible',
                    whiteSpace: 'pre'
                  }}>
                    <code className={`${classes.txid} ${classes.txidText}`}>
                      {firstLine}
                    </code>
                  </pre>
                  {secondLine && (
                    <pre style={{
                      margin: 0,
                      overflow: 'visible',
                      whiteSpace: 'pre'
                    }}>
                      <code className={`${classes.txid} ${classes.txidText}`}>
                        {secondLine}
                      </code>
                    </pre>
                  )}
                </div>
              </Box>
              {/* Not disabled after copying, so keyboard focus is not lost (WCAG 2.4.3). */}
              <IconButton
                onClick={handleCopy}
                aria-label={copied ? t('action_transaction_id_copied') : t('a11y_copy_txid')}
                size="small"
                sx={{
                  flexShrink: 0,
                  backgroundColor: theme.tokens.fillSecondary,
                  '&:hover': {
                    backgroundColor: theme.tokens.fill,
                  }
                }}
              >
                {copied ? <CheckmarkIcon /> : <CopyOutlineIcon />}
              </IconButton>
            </div>
          </Paper>

          {/* Transaction Summary */}
          <Paper elevation={0} className={classes.detailCard}>
            <div className={classes.sectionTitle}>
              <Typography variant="h6">{t('action_transaction_summary')}</Typography>
            </div>
            <Box sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' },
              gap: 2
            }}>
              <Box sx={{
                p: 2,
                bgcolor: 'background.paper',
                borderRadius: 2,
                textAlign: 'center'
              }}>
                <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 1 }}>
                  {t('action_total_input')}
                </Typography>
                <Typography
                  variant="h6"
                  sx={{
                    color: 'info.main'
                  }}
                >
                  <AmountDisplay>{totalInputAmount}</AmountDisplay>
                </Typography>
              </Box>

              <Box sx={{
                p: 2,
                bgcolor: 'background.paper',
                borderRadius: 2,
                textAlign: 'center'
              }}>
                <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 1 }}>
                  {t('action_total_output')}
                </Typography>
                <Typography
                  variant="h6"
                  sx={{
                    color: 'text.primary'
                  }}
                >
                  <AmountDisplay>{totalOutputAmount}</AmountDisplay>
                </Typography>
              </Box>

              <Box sx={{
                p: 2,
                bgcolor: 'background.paper',
                borderRadius: 2,
                textAlign: 'center'
              }}>
                <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 1 }}>
                  {t('action_network_fees')}
                </Typography>
                <Typography
                  variant="h6"
                  sx={{
                    color: 'warning.main'
                  }}
                >
                  <AmountDisplay>{fees || 0}</AmountDisplay>
                </Typography>
              </Box>
            </Box>
          </Paper>

          {/* Inputs Section */}
          {inputs && inputs.length > 0 && (
            <Paper elevation={0} className={classes.detailCard}>
              <div className={classes.sectionTitle}>
                <ArrowDownIcon color="primary" />
                <Typography variant="h6">{t('action_inputs')}</Typography>
                <Typography variant="body2" color="textSecondary">
                  ({inputs.length})
                </Typography>
              </div>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {inputs.map((input, index) => (
                  <Box
                    key={index}
                    sx={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      p: 2,
                      bgcolor: 'background.paper',
                      borderRadius: 2,
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography
                        variant="caption"
                        color="textSecondary"
                        sx={{ display: 'block', mb: 0.5 }}
                      >
                        {t('action_input_number', { number: index + 1 })}
                      </Typography>
                      <Typography variant="body2">
                        {input.inputDescription}
                      </Typography>
                    </Box>
                    <Box sx={{ ml: 2, flexShrink: 0 }}>
                      <Typography
                        variant="subtitle2"
                        sx={{ color: 'text.primary' }}
                      >
                        <AmountDisplay description={input.inputDescription}>
                          {input.sourceSatoshis}
                        </AmountDisplay>
                      </Typography>
                    </Box>
                  </Box>
                ))}
              </Box>
            </Paper>
          )}

          {/* Outputs Section */}
          {outputs && outputs.length > 0 && (
            <Paper elevation={0} className={classes.detailCard}>
              <div className={classes.sectionTitle}>
                <ArrowUpIcon color="primary" />
                <Typography variant="h6">{t('action_outputs')}</Typography>
                <Typography variant="body2" color="textSecondary">
                  ({outputs.length})
                </Typography>
              </div>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {outputs.map((output, index) => (
                  <Box
                    key={index}
                    sx={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      p: 2,
                      bgcolor: 'background.paper',
                      borderRadius: 2,
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography
                        variant="caption"
                        color="textSecondary"
                        sx={{ display: 'block', mb: 0.5 }}
                      >
                        {t('action_output_number', { number: index + 1 })}
                      </Typography>
                      <Typography
                        variant="body2"
                        title={output.outputDescription}
                        sx={{
                          wordBreak: 'break-word',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                        }}
                      >
                        {output.outputDescription}
                      </Typography>
                    </Box>
                    <Box sx={{ ml: 2, flexShrink: 0 }}>
                      <Typography
                        variant="subtitle2"
                        sx={{ color: 'text.primary' }}
                      >
                        <AmountDisplay description={output.outputDescription}>
                          {output.satoshis}
                        </AmountDisplay>
                      </Typography>
                    </Box>
                  </Box>
                ))}
              </Box>
            </Paper>
          )}
        </Box>
      </AccordionDetails>
      <Snackbar
        open={copied}
        autoHideDuration={2000}
        onClose={() => setCopied(false)}
        anchorOrigin={{
          vertical: 'top',
          horizontal: 'right',
        }}
      >
        <Alert severity="success" role="status">{t('action_transaction_id_copied')}</Alert>
      </Snackbar>
    </Accordion>
  );
};

export default Action;
