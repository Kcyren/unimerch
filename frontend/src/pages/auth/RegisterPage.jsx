// src/pages/auth/RegisterPage.jsx
// Multi-step registration page for UniMerch.
// Step 1: Account type selection
// Step 2: Personal & login details
// Step 3: Student details + COR file upload (students only)
// Step 4: Confirmation / pending approval notice

import React, { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, TextField, Button, Typography, Alert,
  InputAdornment, IconButton, CircularProgress, Link, Stepper,
  Step, StepLabel, MenuItem, Select, FormControl, InputLabel,
  FormHelperText, Chip, LinearProgress,
} from '@mui/material';
import VisibilityIcon     from '@mui/icons-material/Visibility';
import VisibilityOffIcon  from '@mui/icons-material/VisibilityOff';
import SchoolIcon         from '@mui/icons-material/School';
import UploadFileIcon     from '@mui/icons-material/UploadFile';
import CheckCircleIcon    from '@mui/icons-material/CheckCircle';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';

import { registerUser } from '@/api/authApi';

// ─── Constants ────────────────────────────────────────────────────────────────
const STUDENT_ROLES = ['student', 'class_president'];

const ROLE_OPTIONS = [
  { value: 'student',         label: 'Student',              group: 'Buyer' },
  { value: 'class_president', label: 'Class President',      group: 'Buyer' },
  { value: 'faculty',         label: 'Faculty / Instructor', group: 'Buyer' },
  { value: 'employee',        label: 'University Employee',  group: 'Buyer' },
  { value: 'guest',           label: 'Guest / Alumni',       group: 'Buyer' },
  { value: 'seller',          label: 'Seller / Master Holder', group: 'Seller' },
  { value: 'finance_handler', label: 'Finance Handler',      group: 'Seller' },
];

const COURSES = [
  'Bachelor of Science in Information Technology',
  'Bachelor of Science in Computer Science',
  'Bachelor of Science in Education',
  'Bachelor of Science in Criminology',
  'Bachelor of Science in Business Administration',
  'Bachelor of Science in Nursing',
  'Bachelor of Science in Agriculture',
  'Bachelor of Science in Civil Engineering',
  'Other',
];

const STEPS = ['Account Type', 'Your Details', 'Verification', 'Done'];

// ── File size helper ──────────────────────────────────────────────────────────
const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

// ─── Main Component ───────────────────────────────────────────────────────────
const RegisterPage = () => {
  const navigate = useNavigate();

  const [activeStep,   setActiveStep]   = useState(0);
  const [selectedRole, setSelectedRole] = useState('');
  const [corFile,      setCorFile]      = useState(null);
  const [corError,     setCorError]     = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [serverError,  setServerError]  = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isStudentRole = STUDENT_ROLES.includes(selectedRole);

  const {
    register,
    handleSubmit,
    control,
    watch,
    trigger,
    formState: { errors },
  } = useForm({ mode: 'onTouched' });

  // ── COR file handler ────────────────────────────────────────────────────────
  const handleCorFile = (e) => {
    const file = e.target.files?.[0];
    setCorError('');
    if (!file) return;

    const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!ALLOWED.includes(file.type)) {
      setCorError('Only JPEG, PNG, or PDF files are accepted.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setCorError('File must be 5 MB or smaller.');
      return;
    }
    setCorFile(file);
  };

  // ── Step navigation ─────────────────────────────────────────────────────────
  const handleNext = async () => {
    // Step 0: just need role selected
    if (activeStep === 0) {
      if (!selectedRole) return;
      setActiveStep(1);
      return;
    }
    // Step 1: validate personal fields
    if (activeStep === 1) {
      const valid = await trigger(['name', 'email', 'password']);
      if (valid) setActiveStep(2);
      return;
    }
    // Step 2 (student): validate student fields + COR
    if (activeStep === 2 && isStudentRole) {
      const valid = await trigger(['studentId', 'course', 'section']);
      if (!corFile) { setCorError('Please upload your COR file.'); return; }
      if (valid) handleSubmit(onSubmit)();
      return;
    }
    // Step 2 (non-student): submit directly
    if (activeStep === 2 && !isStudentRole) {
      handleSubmit(onSubmit)();
    }
  };

  const handleBack = () => setActiveStep((s) => s - 1);

  // ── Final submit ────────────────────────────────────────────────────────────
  const onSubmit = async (data) => {
    setServerError('');
    setIsSubmitting(true);
    try {
      await registerUser({ ...data, role: selectedRole }, corFile);
      setActiveStep(3); // success step
    } catch (err) {
      setServerError(
        err.response?.data?.message ?? 'Registration failed. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Render steps ────────────────────────────────────────────────────────────

  const StepAccountType = () => (
    <Box>
      <Typography variant="body1" color="text.secondary" mb={2}>
        Select your role in the SorSU-Bulan Campus merchandise system.
      </Typography>

      {['Buyer', 'Seller'].map((group) => (
        <Box key={group} mb={2}>
          <Typography variant="overline" color="text.secondary" fontWeight={700}>
            {group} Roles
          </Typography>
          <Box display="flex" flexWrap="wrap" gap={1} mt={0.5}>
            {ROLE_OPTIONS.filter((r) => r.group === group).map((r) => (
              <Chip
                key={r.value}
                label={r.label}
                onClick={() => setSelectedRole(r.value)}
                variant={selectedRole === r.value ? 'filled' : 'outlined'}
                color={selectedRole === r.value ? 'primary' : 'default'}
                sx={{ cursor: 'pointer', fontWeight: selectedRole === r.value ? 700 : 400 }}
              />
            ))}
          </Box>
        </Box>
      ))}

      {selectedRole && (
        <Alert severity="info" sx={{ mt: 1, borderRadius: 2 }}>
          {STUDENT_ROLES.includes(selectedRole)
            ? 'You will need to upload your Certificate of Registration (COR) for verification.'
            : 'Your account will be created immediately after registration.'}
        </Alert>
      )}
    </Box>
  );

  const StepPersonalDetails = () => (
    <Box display="flex" flexDirection="column" gap={2}>
      <TextField
        label="Full Name"
        autoFocus
        error={!!errors.name}
        helperText={errors.name?.message}
        {...register('name', {
          required: 'Full name is required.',
          minLength: { value: 2, message: 'Name must be at least 2 characters.' },
          maxLength: { value: 100, message: 'Name must not exceed 100 characters.' },
        })}
      />
      <TextField
        label="Email Address"
        type="email"
        autoComplete="email"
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
      <TextField
        label="Password"
        type={showPassword ? 'text' : 'password'}
        autoComplete="new-password"
        error={!!errors.password}
        helperText={
          errors.password?.message ??
          'Min. 8 characters, at least one uppercase letter and one number.'
        }
        InputProps={{
          endAdornment: (
            <InputAdornment position="end">
              <IconButton onClick={() => setShowPassword((v) => !v)} edge="end">
                {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
              </IconButton>
            </InputAdornment>
          ),
        }}
        {...register('password', {
          required: 'Password is required.',
          minLength: { value: 8, message: 'Password must be at least 8 characters.' },
          pattern: {
            value: /^(?=.*[A-Z])(?=.*\d).+$/,
            message: 'Password must contain at least one uppercase letter and one number.',
          },
        })}
      />
    </Box>
  );

  const StepVerification = () => (
    <Box display="flex" flexDirection="column" gap={2}>
      {isStudentRole ? (
        <>
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Please provide your student details. Your account will be reviewed by the
            Registrar before activation.
          </Alert>

          {/* Student ID */}
          <TextField
            label="Student ID"
            autoFocus
            error={!!errors.studentId}
            helperText={errors.studentId?.message}
            {...register('studentId', {
              required: 'Student ID is required.',
              maxLength: { value: 20, message: 'Student ID must not exceed 20 characters.' },
            })}
          />

          {/* Course */}
          <FormControl fullWidth error={!!errors.course}>
            <InputLabel>Course / Program</InputLabel>
            <Controller
              name="course"
              control={control}
              rules={{ required: 'Please select your course.' }}
              render={({ field }) => (
                <Select {...field} label="Course / Program" value={field.value ?? ''}>
                  {COURSES.map((c) => (
                    <MenuItem key={c} value={c}>{c}</MenuItem>
                  ))}
                </Select>
              )}
            />
            {errors.course && (
              <FormHelperText>{errors.course.message}</FormHelperText>
            )}
          </FormControl>

          {/* Section */}
          <TextField
            label="Section (e.g. BSIT 3-A)"
            error={!!errors.section}
            helperText={errors.section?.message}
            {...register('section', {
              required: 'Section is required.',
            })}
          />

          {/* COR Upload */}
          <Box>
            <Typography variant="body2" fontWeight={600} mb={1}>
              Certificate of Registration (COR)
              <Typography component="span" color="error.main"> *</Typography>
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" mb={1}>
              Upload your official COR from SorSU-Bulan Registrar. Accepted: PDF, JPEG, PNG (max 5 MB).
            </Typography>

            <Box
              component="label"
              htmlFor="cor-upload"
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.5,
                border: '2px dashed',
                borderColor: corError ? 'error.main' : corFile ? 'success.main' : 'divider',
                borderRadius: 2, p: 2, cursor: 'pointer',
                bgcolor: corFile ? 'success.50' : 'background.default',
                transition: 'all 0.2s',
                '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
              }}
            >
              <input
                id="cor-upload"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                hidden
                onChange={handleCorFile}
              />
              {corFile ? (
                <>
                  <InsertDriveFileIcon color="success" />
                  <Box flex={1}>
                    <Typography variant="body2" fontWeight={600} color="success.main">
                      {corFile.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatBytes(corFile.size)}
                    </Typography>
                  </Box>
                  <CheckCircleIcon color="success" />
                </>
              ) : (
                <>
                  <UploadFileIcon color="action" sx={{ fontSize: 32 }} />
                  <Box>
                    <Typography variant="body2" fontWeight={600}>
                      Click to upload COR file
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      PDF, JPEG, or PNG — max 5 MB
                    </Typography>
                  </Box>
                </>
              )}
            </Box>

            {corError && (
              <FormHelperText error sx={{ mt: 0.5, mx: 1.5 }}>
                {corError}
              </FormHelperText>
            )}

            {/* Upload progress indicator — shown during submit */}
            {isSubmitting && corFile && (
              <LinearProgress sx={{ mt: 1, borderRadius: 1 }} />
            )}
          </Box>
        </>
      ) : (
        /* Non-student: just a summary before submit */
        <Alert severity="success" sx={{ borderRadius: 2 }}>
          You&apos;re almost done! Click <strong>Register</strong> to create your account.
          No document upload is required for your account type.
        </Alert>
      )}
    </Box>
  );

  const StepDone = () => (
    <Box display="flex" flexDirection="column" alignItems="center" gap={2} py={2}>
      <CheckCircleIcon sx={{ fontSize: 72, color: 'success.main' }} />
      <Typography variant="h6" fontWeight={700} textAlign="center">
        Registration Successful!
      </Typography>
      {isStudentRole ? (
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          Your account is <strong>pending Registrar approval</strong>. The Registrar will
          review your COR file and activate your account. You will be notified via email
          once your account is approved.
        </Alert>
      ) : (
        <Alert severity="success" sx={{ borderRadius: 2 }}>
          Your account has been created. You can now log in.
        </Alert>
      )}
      <Button
        variant="contained"
        fullWidth
        size="large"
        onClick={() => navigate('/login')}
        sx={{ mt: 1 }}
      >
        Go to Login
      </Button>
    </Box>
  );

  const STEP_CONTENT = [
    <StepAccountType key={0} />,
    <StepPersonalDetails key={1} />,
    <StepVerification key={2} />,
    <StepDone key={3} />,
  ];

  // ── Page render ─────────────────────────────────────────────────────────────
  return (
    <Box
      minHeight="100vh"
      display="flex"
      alignItems="center"
      justifyContent="center"
      sx={{
        background: 'linear-gradient(135deg, #5C0000 0%, #8B0000 50%, #1F3864 100%)',
        p: 2,
        py: 4,
      }}
    >
      <Card sx={{ width: '100%', maxWidth: 520, borderRadius: 3 }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>

          {/* Header */}
          <Box display="flex" alignItems="center" gap={1.5} mb={3}>
            <Box
              sx={{
                width: 44, height: 44, borderRadius: '50%',
                bgcolor: 'primary.main', display: 'flex',
                alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              }}
            >
              <SchoolIcon sx={{ color: '#fff', fontSize: 24 }} />
            </Box>
            <Box>
              <Typography variant="h6" fontWeight={700} color="primary.main" lineHeight={1}>
                UniMerch
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Create your account
              </Typography>
            </Box>
          </Box>

          {/* Stepper */}
          <Stepper activeStep={activeStep} sx={{ mb: 3 }} alternativeLabel>
            {STEPS.map((label) => (
              <Step key={label}>
                <StepLabel sx={{ '& .MuiStepLabel-label': { fontSize: '0.72rem' } }}>
                  {label}
                </StepLabel>
              </Step>
            ))}
          </Stepper>

          {/* Server error */}
          {serverError && (
            <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>
              {serverError}
            </Alert>
          )}

          {/* Step content */}
          <Box component="form" noValidate>
            {STEP_CONTENT[activeStep]}
          </Box>

          {/* Navigation buttons */}
          {activeStep < 3 && (
            <Box display="flex" justifyContent="space-between" mt={3} gap={1}>
              <Button
                variant="outlined"
                onClick={activeStep === 0 ? () => navigate('/login') : handleBack}
                disabled={isSubmitting}
                sx={{ minWidth: 100 }}
              >
                {activeStep === 0 ? 'Back to Login' : 'Back'}
              </Button>

              <Button
                variant="contained"
                onClick={handleNext}
                disabled={
                  isSubmitting ||
                  (activeStep === 0 && !selectedRole)
                }
                sx={{ minWidth: 120 }}
              >
                {isSubmitting ? (
                  <CircularProgress size={20} color="inherit" />
                ) : activeStep === 2 ? (
                  'Register'
                ) : (
                  'Next'
                )}
              </Button>
            </Box>
          )}

          {/* Login link */}
          {activeStep < 3 && (
            <Typography variant="body2" textAlign="center" color="text.secondary" mt={2.5}>
              Already have an account?{' '}
              <Link component={RouterLink} to="/login" color="primary" fontWeight={600} underline="hover">
                Sign in
              </Link>
            </Typography>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};

export default RegisterPage;
