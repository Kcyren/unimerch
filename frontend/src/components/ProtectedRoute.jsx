// src/components/ProtectedRoute.jsx
// Wraps routes that require authentication (and optionally a specific role).
// Redirects unauthenticated users to /login.
// Returns 403 UI for authenticated users with wrong role.

import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Box, Typography, Button } from '@mui/material';
import LockIcon from '@mui/icons-material/Lock';
import useAuthStore from '@/store/authStore';

const ProtectedRoute = ({ children, allowedRoles = [] }) => {
  const { isAuthenticated, user } = useAuthStore();
  const location = useLocation();

  // Not logged in — redirect to login, preserve intended destination
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Logged in but wrong role
  if (allowedRoles.length > 0 && !allowedRoles.includes(user?.role)) {
    return (
      <Box
        display="flex" flexDirection="column" alignItems="center"
        justifyContent="center" minHeight="60vh" gap={2} p={4}
      >
        <LockIcon sx={{ fontSize: 64, color: 'error.main', opacity: 0.7 }} />
        <Typography variant="h5" fontWeight={700} color="error.main">
          Access Denied
        </Typography>
        <Typography variant="body1" color="text.secondary" textAlign="center">
          You do not have permission to view this page.
        </Typography>
        <Button variant="contained" href="/" sx={{ mt: 1 }}>
          Go to Home
        </Button>
      </Box>
    );
  }

  return children;
};

export default ProtectedRoute;
