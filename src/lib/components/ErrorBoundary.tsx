import React, { Component, ErrorInfo, ReactNode } from 'react';
import { withTranslation, WithTranslation } from 'react-i18next';
import { Box, Typography, Button, Paper } from '@mui/material';
import { ErrorArt } from './art/ErrorArt'

interface Props extends WithTranslation {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
  errorInfo?: ErrorInfo;
}

/**
 * Error Boundary component that catches React errors in child components
 * and displays a fallback UI instead of crashing the whole app
 */
class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
    this.setState({
      error,
      errorInfo,
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: undefined, errorInfo: undefined });
  };

  render() {
    const { t } = this.props;

    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '400px',
            p: 3,
          }}
        >
          <Paper
            elevation={3}
            sx={{
              p: 4,
              maxWidth: '600px',
              textAlign: 'center',
            }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2 }}><ErrorArt /></Box>
            <Box role="alert">
              <Typography variant="h3" component="h1" sx={{ mb: 1 }}>
                {t('error_boundary_something_went_wrong')}
              </Typography>
              <Typography variant="body2" color="textSecondary">
                {t('error_boundary_error_occurred')}
              </Typography>
            </Box>
            {this.state.error && (
              <Box
                // Scrollable, so it must be reachable by keyboard (WCAG 2.1.1).
                tabIndex={0}
                role="region"
                aria-label={t('a11y_error_details')}
                sx={{
                  mt: 2,
                  p: 2,
                  bgcolor: 'action.hover',
                  borderRadius: 1,
                  textAlign: 'left',
                  maxHeight: '200px',
                  overflow: 'auto',
                }}
              >
                <Typography variant="body2" sx={{ fontFamily: theme => theme.fonts.mono, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {this.state.error.toString()}
                </Typography>
                {this.state.errorInfo && (
                  <Typography
                    variant="caption"
                    sx={{ fontFamily: theme => theme.fonts.mono, whiteSpace: 'pre-wrap', display: 'block', mt: 1 }}
                  >
                    {this.state.errorInfo.componentStack}
                  </Typography>
                )}
              </Box>
            )}
            <Button variant="contained" onClick={this.handleReset} sx={{ mt: 3 }}>
              {t('error_boundary_try_again')}
            </Button>
          </Paper>
        </Box>
      );
    }

    return this.props.children;
  }
}

export default withTranslation()(ErrorBoundary);
