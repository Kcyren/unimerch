// src/routes/authRoutes.js
// Express router for all /api/v1/auth/* endpoints.

const express    = require('express');
const router     = express.Router();

const authController = require('../controllers/AuthController');
const { verifyToken }        = require('../middleware/verifyToken');
const { uploadCOR, handleMulterError } = require('../middleware/multerUpload');
const validate               = require('../middleware/validate');
const { registerRules, loginRules } = require('../utils/validators');

// ── POST /api/v1/auth/register ────────────────────────────────────────────────
// Multer runs first (parses multipart/form-data + COR file),
// then validation rules run on the parsed body fields.
router.post(
  '/register',
  handleMulterError(uploadCOR),   // parse multipart form + optional corFile
  registerRules,                  // validate body fields
  validate,                       // return 422 if any field fails
  authController.register
);

// ── POST /api/v1/auth/login ───────────────────────────────────────────────────
router.post(
  '/login',
  loginRules,
  validate,
  authController.login
);

// ── POST /api/v1/auth/logout ──────────────────────────────────────────────────
router.post('/logout', authController.logout);

// ── GET /api/v1/auth/me ───────────────────────────────────────────────────────
// Returns the logged-in user's profile. Requires a valid JWT.
router.get('/me', verifyToken, authController.me);

module.exports = router;
