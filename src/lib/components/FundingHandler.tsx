import { pillTabs } from './pillTabs'
import { useState, useEffect, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography, TextField, Box, IconButton, Tooltip, Tabs, Tab } from '@mui/material'
import CustomDialog from './CustomDialog'
import { WalletContext } from '../WalletContext'
import { WalletInterface } from '@bsv/sdk'
import { toast } from '../utils/toast'

import WalletFundingFlow from './WalletFundingFlow'
import { CopyOutlineIcon } from './icons'

interface TabPanelProps {
  children?: React.ReactNode
  index: number
  value: number
}

const TabPanel: React.FC<TabPanelProps> = ({ children, value, index }) => {
  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`funding-tabpanel-${index}`}
      aria-labelledby={`funding-tab-${index}`}
    >
      {value === index && <Box sx={{ pt: 3 }}>{children}</Box>}
    </div>
  )
}

const FundingHandler: React.FC = () => {
  const { t } = useTranslation()
  const { setWalletFunder, network, chain } = useContext(WalletContext)
  const [open, setOpen] = useState(false)
  const [identityKey, setIdentityKey] = useState('')
  const [paymentTX, setPaymentTX] = useState<string>('')
  const [resolveFn, setResolveFn] = useState<Function>(() => { })
  const [wallet, setWallet] = useState<WalletInterface | null>(null)
  const [adminOriginator, setAdminOriginator] = useState<string>('')
  const [tabValue, setTabValue] = useState(0)

  useEffect(() => {
    setWalletFunder((() => {
      return async (_: number[], wallet: WalletInterface, adminOriginator: string): Promise<void> => {
        return new Promise<void>(async resolve => {
          try {
            const identityKey = (await wallet.getPublicKey({ identityKey: true }, adminOriginator)).publicKey
            setIdentityKey(identityKey)
          } catch (e) {
            setIdentityKey('')
          }
          setResolveFn(() => resolve)
          setWallet(wallet)
          setAdminOriginator(adminOriginator)
          setOpen(true)
        })
      }
    }) as any)
  }, [])

  const handleClose = () => {
    setOpen(false)
    resolveFn()
  }

  const handleFundingComplete = () => {
    setOpen(false)
    resolveFn()
  }

  const handleFunded = async () => {
    try {
      const payment = JSON.parse(paymentTX)
      await wallet.internalizeAction(payment, adminOriginator)
      toast.success(t('funding_success'))
      handleFundingComplete()
    } catch (e: any) {
      toast.error(e.message)
      console.error(e)
    }
  }

  const handleTabChange = (event: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue)
  }

  // const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
  //   const file = e.target.files && e.target.files[0]
  //   if (!file) return
  //   const reader = new FileReader()
  //   reader.onload = evt => {
  //     const text = evt.target?.result as string
  //     setPaymentTX(text.trim())
  //   }
  //   reader.readAsText(file)
  //   setFileName(file.name)
  // }

  return (
    <CustomDialog sheet open={open} onClose={handleClose} title={t('funding_dialog_title')} maxWidth="md">
      <Box>
        <Tabs value={tabValue} onChange={handleTabChange} aria-label={t('funding_aria_label')} sx={theme => ({ ...pillTabs(theme), width: 'fit-content', maxWidth: '100%', mb: 1 })}>
          <Tab label={t('funding_tab_simple')} id="funding-tab-0" aria-controls="funding-tabpanel-0" />
          <Tab label={t('funding_tab_advanced')} id="funding-tab-1" aria-controls="funding-tabpanel-1" />
        </Tabs>

        <TabPanel value={tabValue} index={0}>
          {wallet && adminOriginator && (
            <WalletFundingFlow
              wallet={wallet}
              adminOriginator={adminOriginator}
              network={network === 'mainnet' ? 'mainnet' : 'testnet'}
              chain={chain}
              onFundingComplete={handleFundingComplete}
            />
          )}
        </TabPanel>

        <TabPanel value={tabValue} index={1}>
          <Typography id="funding-identity-key-label" variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('funding_identity_key_label')}
          </Typography>
          <Box role="group" aria-labelledby="funding-identity-key-label" sx={{ mb: 3, display: 'flex', alignItems: 'center', bgcolor: theme => theme.tokens.fillTertiary, py: 1, pl: 1.5, pr: 1, minHeight: 44, borderRadius: 2 }}>
            <Typography variant="body2" sx={{ flexGrow: 1, userSelect: 'all', wordBreak: 'break-all', fontFamily: theme => theme.fonts.mono }}>
              {identityKey}
            </Typography>
            <Tooltip title={t('funding_copy_tooltip')}>
              <IconButton
                size="small"
                aria-label={t('funding_copy_tooltip')}
                onClick={() => {
                  navigator.clipboard.writeText(identityKey)
                    .then(() => toast.success(t('funding_copy_success')))
                    .catch(err => { console.error('[FundingHandler] Copy failed:', err); toast.error(t('funding_copy_error')) })
                }}
              >
                <CopyOutlineIcon fontSize="small" aria-hidden="true" />
              </IconButton>
            </Tooltip>
          </Box>
          <TextField
            label={t('funding_json_label')}
            placeholder={t('funding_json_placeholder')}
            multiline
            fullWidth
            rows={8}
            value={paymentTX}
            onChange={e => setPaymentTX(e.target.value)}
            variant="outlined"
            sx={{
              '& .MuiInputBase-input': { typography: 'body2', fontFamily: (theme) => theme.fonts.mono },
              // Field border at 3:1 and a clear focus ring (WCAG 1.4.11, 2.4.7).
              '& .MuiOutlinedInput-root': {
                '& fieldset': {
                  borderColor: (theme) => theme.tokens.controlBorder,
                  borderWidth: '1px'
                },
                '&:hover fieldset': {
                  borderColor: 'text.primary'
                },
                '&.Mui-focused fieldset': {
                  borderColor: 'info.main',
                  borderWidth: '2px'
                }
              }
            }}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
            <Button variant="contained" onClick={handleFunded} disabled={!paymentTX}>
              {t('funding_button')}
            </Button>
          </Box>
        </TabPanel>
      </Box>
    </CustomDialog>
  )
}

export default FundingHandler