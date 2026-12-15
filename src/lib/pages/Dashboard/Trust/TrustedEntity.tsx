/* eslint-disable react/prop-types */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Typography,
  Box,
  Slider,
  IconButton,
  Button,
  Chip,
  Tooltip,
  Card,
  CardContent,
  Divider,
  Collapse,
  Link
} from '@mui/material'

import CopyButton from '../../../components/CopyButton'
import { undoToast } from '../../../utils/undoToast'
import { Certifier } from '@bsv/wallet-toolbox-client'
import { certifierIconUrl, restoreRemovedCertifier } from './certifier'
import deterministicImage from '../../../utils/deterministicImage'
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, InformationCircleOutlineIcon, RibbonOutlineIcon } from '../../../components/icons'

const TrustedEntity = ({ entity, setTrustedEntities, classes, history }: { history: any, classes: any, setTrustedEntities: Function, entity: Certifier, trustedEntities: Certifier[] }) => {
  const { t } = useTranslation()
  // The points come from the list, so a reset or an undo that swaps the list shows its own points.
  const trust = entity.trust
  const [expanded, setExpanded] = useState(false)

  /** A new copy of the one certifier (never edited in place: undo and the defaults keep theirs). */
  const handleTrustChange = (e, v) => {
    setTrustedEntities(old => old.map(item => item.identityKey === entity.identityKey ? { ...item, trust: v } : item))
  }

  /**
   * Removing a provider only changes the unsaved list (Save writes it), so it is undone in place
   * rather than confirmed first: Undo puts the same provider back where it was.
   */
  const handleDelete = () => {
    let before: Certifier[] = []
    setTrustedEntities(old => {
      before = old
      return old.filter(e => e !== entity)
    })
    // This card goes away with its button; keep focus on the list's heading.
    document.getElementById('trust-network-heading')?.focus()
    undoToast(t('trust_entity_removed', { name: entity.name }), {
      commit: () => {},
      undo: () => setTrustedEntities(old => restoreRemovedCertifier(old, before, entity)),
    })
  }

  // Format identity key for display
  const formatIdentityKey = (key) => {
    if (!key) return '';
    const start = key.substring(0, 8);
    const end = key.substring(key.length - 8);
    return `${start}...${end}`;
  }

  return (
    <>
      <Card
        elevation={0}
        sx={{
          mb: 3,
          borderRadius: 4,
          bgcolor: 'background.paper'
        }}
      >
        <CardContent sx={{ p: 0 }}>
          <Box
            sx={{
              position: 'relative',
              p: 2,
            }}
          >
            {/* Delete Button - Positioned absolutely in the top right */}
            <IconButton
              onClick={handleDelete}
              size="small"
              aria-label={t('a11y_trust_remove_entity', { name: entity.name })}
              sx={{
                position: 'absolute',
                top: 8,
                right: 8,
                zIndex: 1,
                bgcolor: 'background.paper',
                boxShadow: 1,
                '&:hover': {
                  bgcolor: 'error.main',
                  color: 'error.contrastText'
                }
              }}
            >
              <CloseIcon aria-hidden fontSize='small' />
            </IconButton>

            {/* Entity Information */}
            <Box
              sx={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 2,
                pr: 5 // Add padding to the right to make space for the delete button
              }}
            >
              <Box
                component="img"
                src={certifierIconUrl(entity) || deterministicImage(entity.identityKey)}
                // A logo that won't load (gone, or blocked) shows the generated picture instead.
                onError={(e: React.SyntheticEvent<HTMLImageElement>) => {
                  const fallback = deterministicImage(entity.identityKey)
                  if (e.currentTarget.src !== fallback) e.currentTarget.src = fallback
                }}
                alt=""
                sx={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  bgcolor: theme => theme.tokens.fillTertiary
                }}
              />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
                  <Typography variant="h5" component="h3" sx={{ mr: 1 }}>
                    {entity.name}
                  </Typography>
                  <Tooltip title={t('trust_entity_verified_tooltip')}>
                    <RibbonOutlineIcon color="info" fontSize="small" titleAccess={t('trust_entity_verified_tooltip')} />
                  </Tooltip>
                </Box>
                <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
                  {entity.description}
                </Typography>

                {/* Identity Key with Copy Button */}
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    bgcolor: theme => theme.tokens.fillTertiary,
                    borderRadius: 2,
                    p: 0.75,
                    mb: 1
                  }}
                >
                  <Tooltip title={t('trust_entity_identity_key_tooltip')}>
                    <InformationCircleOutlineIcon fontSize="small" color="action" sx={{ mr: 1 }} titleAccess={t('trust_entity_identity_key_tooltip')} />
                  </Tooltip>
                  <Typography
                    variant="caption"
                    component="span"
                    title={entity.identityKey}
                    sx={{
                      fontFamily: theme => theme.fonts.mono,
                      flex: 1
                    }}
                  >
                    {formatIdentityKey(entity.identityKey)}
                  </Typography>
                  <CopyButton value={entity.identityKey} label={t('a11y_trust_copy_key_for', { name: entity.name })} sx={{ ml: 1 }} />
                </Box>

                {/* Trust Level Chip */}
                <Chip
                  label={t('trust_entity_trust_level', { trust, max: 10 })}
                  color={trust > 7 ? "success" : trust > 4 ? "info" : "default"}
                  size="small"
                  sx={{ mr: 1 }}
                />

                {/* Expand Button for more details */}
                <Button
                  size="small"
                  endIcon={expanded ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
                  onClick={() => setExpanded(!expanded)}
                  aria-expanded={expanded}
                  aria-controls={`trust-entity-details-${entity.identityKey}`}
                  sx={{ textTransform: 'none' }}
                >
                  {expanded ? t('trust_entity_less_details') : t('trust_entity_more_details')}
                </Button>
              </Box>
            </Box>
          </Box>

          <Collapse in={expanded} id={`trust-entity-details-${entity.identityKey}`}>
            <Divider />
            <Box sx={{ p: 2 }}>
              {/* Additional Entity Details */}
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {t('trust_entity_full_identity_key')}
              </Typography>
              <Box
                sx={{
                  bgcolor: theme => theme.tokens.fillTertiary,
                  p: 1.5,
                  borderRadius: 2,
                  mb: 2,
                  wordBreak: 'break-all',
                  typography: 'caption',
                  fontFamily: theme => theme.fonts.mono
                }}
              >
                {entity.identityKey}
              </Box>

              {/* Additional entity details can be added here if needed */}
            </Box>
          </Collapse>

          <Divider />

          {/* Trust Slider Controls */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              p: 2,
              gap: 2
            }}
          >
            <Typography aria-hidden sx={{ minWidth: '45px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              <strong>{trust}</strong> / 10
            </Typography>
            <Slider
              onChange={handleTrustChange}
              aria-label={t('a11y_trust_points_for', { name: entity.name })}
              getAriaValueText={(v) => t('trust_entity_trust_level', { trust: v, max: 10 })}
              min={1}
              max={10}
              step={1}
              value={trust}
              sx={{ flex: 1 }}
              valueLabelDisplay="auto"
            />
          </Box>
        </CardContent>
      </Card>

    </>
  )
}

export default TrustedEntity
