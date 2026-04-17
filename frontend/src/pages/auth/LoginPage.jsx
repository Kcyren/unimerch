// src/pages/auth/LoginPage.jsx
// Login page for UniMerch web application.
// Uses React Hook Form for validation and Zustand for auth state.

import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink, useNavigate, useLocation } from 'react-router-dom';
import {
  Box, Card, CardContent, TextField, Button, Typography,
  Alert, InputAdornment, IconButton, Divider, CircularProgress, Link,
} from '@mui/material';
import VisibilityIcon       from '@mui/icons-material/Visibility';
import VisibilityOffIcon    from '@mui/icons-material/VisibilityOff';
import SchoolIcon           from '@mui/icons-material/School';

import { loginUser }    from '@/api/authApi';
import useAuthStore     from '@/store/authStore';

// ── Role → home route mapping ─────────────────────────────────────────────────
const ROLE_HOME = {
  student:          '/marketplace',
  class_president:  '/marketplace',
  faculty:          '/marketplace',
  employee:         '/marketplace',
  guest:            '/marketplace',
  seller:           '/seller/dashboard',
  finance_handler:  '/finance/queue',
  cashier:          '/cashier/logbook',
  bao:              '/bao/reviews',
  registrar:        '/registrar/queue',
  supply_office:    '/supply/dashboard',
};

const LoginPage = () => {
  const navigate  = useNavigate();
  const location  = useLocation();
  const setAuth   = useAuthStore((s) => s.setAuth);

  const [showPassword, setShowPassword] = useState(false);
  const [serverError,  setServerError]  = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ mode: 'onTouched' });

  // ── Submit handler ──────────────────────────────────────────────────────────
  const onSubmit = async (data) => {
    setServerError('');
    setIsSubmitting(true);
    try {
      const { token, user } = await loginUser(data);
      setAuth(user, token);

      // Redirect to the page they were trying to visit, or role-based home
      const intendedPath = location.state?.from?.pathname;
      const homePath = ROLE_HOME[user.role] ?? '/marketplace';
      navigate(intendedPath && intendedPath !== '/login' ? intendedPath : homePath, { replace: true });
    } catch (err) {
      setServerError(
        err.response?.data?.message ?? 'Login failed. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <Box
      minHeight="100vh"
      display="flex"
      alignItems="center"
      justifyContent="center"
      sx={{ background: 'linear-gradient(135deg, #5C0000 0%, #8B0000 50%, #1F3864 100%)', p: 2 }}
    >
      <Card sx={{ width: '100%', maxWidth: 440, borderRadius: 3 }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>

          {/* ── Logo / Header ── */}
          <Box display="flex" flexDirection="column" alignItems="center" mb={3}>
            <Box
              sx={{
                width: 64, height: 64, borderRadius: '50%',
                bgcolor: 'primary.main', display: 'flex',
                alignItems: 'center', justifyContent: 'center', mb: 1.5,
              }}
            >
              <SchoolIcon sx={{ color: '#fff', fontSize: 36 }} />
            </Box>
            <Typography variant="h5" fontWeight={700} color="primary.main">
              UniMerch
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.5}>
              SorSU-Bulan Campus Merchandise System
            </Typography>
          </Box>

          <Typography variant="h6" fontWeight={600} mb={2.5} textAlign="center">
            Sign In to Your Account
          </Typography>

          {/* ── Server error alert ── */}
          {serverError && (
            <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>
              {serverError}
            </Alert>
          )}

          {/* ── Form ── */}
          <Box component="form" onSubmit={handleSubmit(onSubmit)} noValidate>

            {/* Email */}
            <TextField
              label="Email Address"
              type="email"
              autoComplete="email"
              autoFocus
              sx={{ mb: 2 }}
              error={!!errors.email}
              helperText={errors.email?.message}
              {...register('email', {
                required: 'Email is required.',
                pattern: {
                  value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
                  message: 'Please enter a valid email address.',
                },
              })}
            />

            {/* Password */}
            <TextField
              label="Password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              sx={{ mb: 1 }}
              error={!!errors.password}
              helperText={errors.password?.message}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      onClick={() => setShowPassword((v) => !v)}
                      edge="end"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
              {...register('password', {
                required: 'Password is required.',
              })}
            />

            {/* Forgot password */}
            <Box display="flex" justifyContent="flex-end" mb={2.5}>
              <Link
                component={RouterLink}
                to="/forgot-password"
                variant="body2"
                color="primary"
                underline="hover"
              >
                Forgot password?
              </Link>
            </Box>

            {/* Submit */}
            <Button
              type="submit"
              variant="contained"
              color="primary"
              fullWidth
              size="large"
              disabled={isSubmitting}
              sx={{ mb: 2, py: 1.5 }}
            >
              {isSubmitting
                ? <CircularProgress size={22} color="inherit" />
                : 'Sign In'}
            </Button>

            <Divider sx={{ my: 2 }}>
              <Typography variant="caption" color="text.secondary">OR</Typography>
            </Divider>

            {/* Register link */}
            <Typography variant="body2" textAlign="center" color="text.secondary">
              Don&apos;t have an account?{' '}
              <Link
                component={RouterLink}
                to="/register"
                color="primary"
                fontWeight={600}
                underline="hover"
              >
                Register here
              </Link>
            </Typography>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
};

export default LoginPage;
