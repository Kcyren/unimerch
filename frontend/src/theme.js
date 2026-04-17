// src/theme.js
// MUI v5 theme — SorSU-Bulan Campus branding.
// Primary: dark red #8B0000 | Secondary: navy #1F3864

import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  palette: {
    primary:   { main: '#8B0000', light: '#B22222', dark: '#5C0000', contrastText: '#fff' },
    secondary: { main: '#1F3864', light: '#2E5090', dark: '#0F1C32', contrastText: '#fff' },
    background: { default: '#F5F5F5', paper: '#FFFFFF' },
    text:       { primary: '#212121', secondary: '#616161' },
    error:      { main: '#D32F2F' },
    success:    { main: '#2E7D32' },
    warning:    { main: '#ED6C02' },
  },
  typography: {
    fontFamily: '"Inter", "Roboto", "Helvetica Neue", Arial, sans-serif',
    h4: { fontWeight: 700 },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 8, padding: '10px 24px' },
        containedPrimary: {
          '&:hover': { backgroundColor: '#6B0000' },
        },
      },
    },
    MuiTextField: {
      defaultProps: { variant: 'outlined', fullWidth: true },
    },
    MuiCard: {
      styleOverrides: {
        root: { borderRadius: 12, boxShadow: '0 2px 12px rgba(0,0,0,0.08)' },
      },
    },
    MuiChip: {
      styleOverrides: { root: { borderRadius: 6 } },
    },
  },
});

export default theme;
