// src/App.jsx
// Root component. Defines all client-side routes and wraps the app
// in the MUI ThemeProvider.

import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider, CssBaseline } from '@mui/material';

import theme          from './theme';
import ProtectedRoute from './components/ProtectedRoute';

// ── Auth pages (public) ───────────────────────────────────────────────────────
import LoginPage    from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';

// ── Placeholder pages (replace with real pages as modules are built) ──────────
const ComingSoon = ({ label }) => (
  <div style={{ padding: 40, textAlign: 'center', color: '#8B0000', fontSize: 24 }}>
    🚧 {label} — Coming Soon
  </div>
);

const App = () => (
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <BrowserRouter>
      <Routes>

        {/* ── Public routes ── */}
        <Route path="/login"    element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        {/* ── Buyer routes ── */}
        <Route
          path="/marketplace"
          element={
            <ProtectedRoute allowedRoles={['student','class_president','faculty','employee','guest','alumni']}>
              <ComingSoon label="Marketplace" />
            </ProtectedRoute>
          }
        />

        {/* ── Seller routes ── */}
        <Route
          path="/seller/dashboard"
          element={
            <ProtectedRoute allowedRoles={['seller']}>
              <ComingSoon label="Seller Dashboard" />
            </ProtectedRoute>
          }
        />

        {/* ── Finance routes ── */}
        <Route
          path="/finance/queue"
          element={
            <ProtectedRoute allowedRoles={['finance_handler']}>
              <ComingSoon label="Finance Handler Queue" />
            </ProtectedRoute>
          }
        />

        {/* ── Cashier routes ── */}
        <Route
          path="/cashier/logbook"
          element={
            <ProtectedRoute allowedRoles={['cashier']}>
              <ComingSoon label="Cashier Logbook" />
            </ProtectedRoute>
          }
        />

        {/* ── BAO routes ── */}
        <Route
          path="/bao/reviews"
          element={
            <ProtectedRoute allowedRoles={['bao']}>
              <ComingSoon label="BAO Pricing Review" />
            </ProtectedRoute>
          }
        />

        {/* ── Registrar routes ── */}
        <Route
          path="/registrar/queue"
          element={
            <ProtectedRoute allowedRoles={['registrar']}>
              <ComingSoon label="Registrar Verification Queue" />
            </ProtectedRoute>
          }
        />

        {/* ── Default redirect ── */}
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/login" replace />} />

      </Routes>
    </BrowserRouter>
  </ThemeProvider>
);

export default App;
