import React, { ReactNode, useId } from 'react';
import {
  Typography,
  useMediaQuery,
  DialogProps,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Stack,
  Box
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import BottomSheet from '../BottomSheet';

interface CustomDialogProps extends DialogProps {
  title: string;
  children: ReactNode;
  description?: string;
  actions?: ReactNode;
  minWidth?: string;
  icon?: ReactNode;
  /** Show as a bottom sheet (requests, tasks, details) instead of a centred dialog. */
  sheet?: boolean;
  /** With `sheet`: while something is in flight, the sheet can't be dismissed. */
  busy?: boolean;
}

const CustomDialog: React.FC<CustomDialogProps> = ({ 
  title, 
  description,
  icon,
  children, 
  actions,
  className = '',
  maxWidth,
  fullWidth,
  sheet = false,
  busy,
  ...props 
}) => {
  // No longer need classes from useStyles
  const theme = useTheme();
  const isFullscreen = useMediaQuery(theme.breakpoints.down('sm'));
  // Name and describe the dialog for assistive tech (WCAG 1.3.1, 4.1.2).
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const descriptionId = `${baseId}-description`;

  if (sheet) {
    const { open, onClose, ...rest } = props;
    const width = maxWidth === 'xs' ? 'xs' : maxWidth === 'md' || maxWidth === 'lg' || maxWidth === 'xl' ? 'md' : 'sm';
    return (
      <BottomSheet
        open={open}
        onClose={() => onClose?.({}, 'backdropClick')}
        title={title}
        description={description}
        icon={icon}
        actions={actions}
        width={width}
        busy={busy}
        DialogProps={{ ...rest, className }}
      >
        {children}
      </BottomSheet>
    );
  }

  return (
    <Dialog
      maxWidth={isFullscreen ? undefined : (maxWidth || 'sm')}
      fullWidth={isFullscreen ? true : (fullWidth !== undefined ? fullWidth : true)}
      fullScreen={isFullscreen}
      className={className}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      {...props}
    >
      <DialogTitle component="div">
        <Stack direction="row" spacing={1} alignItems="center">
          {icon}
          {/* variant="inherit" takes DialogTitle's theme type (20/25 bold); h2 keeps the heading level. */}
          <Typography id={titleId} component="h2" variant="inherit">{title}</Typography>
        </Stack>
      </DialogTitle>
      {description && <Box sx={{ px: 3, pb: 1 }}><Typography id={descriptionId} variant="body2" color="text.secondary" sx={{ maxWidth: '68ch' }}>{description}</Typography></Box>}
      <DialogContent>{children}</DialogContent>
      {actions && (
        <DialogActions>
          {actions}
        </DialogActions>
      )}
    </Dialog>
  );
};

export default CustomDialog;
