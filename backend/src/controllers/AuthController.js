// src/controllers/AuthController.js
// OOP controller class that handles HTTP request/response for auth routes.
// Delegates all business logic to AuthService.

const authService = require('../services/AuthService');

class AuthController {

  // ── POST /api/v1/auth/register ────────────────────────────────────────────
  async register(req, res) {
    try {
      const { name, email, password, role, studentId, course, section } = req.body;

      // req.file is set by Multer when a COR file is uploaded
      const corFile = req.file ?? null;

      const result = await authService.register(
        { name, email, password, role, studentId, course, section },
        corFile
      );

      return res.status(201).json(result);
    } catch (err) {
      const status = err.statusCode ?? 500;
      const message = status === 500
        ? 'An unexpected server error occurred. Please try again later.'
        : err.message;

      return res.status(status).json({ message });
    }
  }

  // ── POST /api/v1/auth/login ───────────────────────────────────────────────
  async login(req, res) {
    try {
      const { email, password } = req.body;
      const result = await authService.login({ email, password });

      // Set JWT as HttpOnly cookie (CSRF-safe)
      res.cookie('token', result.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 60 * 60 * 1000, // 1 hour in ms
      });

      // Also return in body so the frontend Axios client can store it in memory
      return res.status(200).json({
        message: 'Login successful.',
        token: result.token,
        user: result.user,
      });
    } catch (err) {
      const status = err.statusCode ?? 500;
      const message = status === 500
        ? 'An unexpected server error occurred. Please try again later.'
        : err.message;

      return res.status(status).json({ message });
    }
  }

  // ── POST /api/v1/auth/logout ──────────────────────────────────────────────
  async logout(req, res) {
    res.clearCookie('token');
    return res.status(200).json({ message: 'Logged out successfully.' });
  }

  // ── GET /api/v1/auth/me ───────────────────────────────────────────────────
  // Returns the currently authenticated user's profile.
  async me(req, res) {
    try {
      const userRepo = require('../repositories/userRepository');
      const { StudentUser, User } = require('../models/User');

      const STUDENT_ROLES = ['student', 'class_president'];
      const userRow = await userRepo.findById(req.user.userId);

      if (!userRow) {
        return res.status(404).json({ message: 'User not found.' });
      }

      let userModel;
      if (STUDENT_ROLES.includes(userRow.role)) {
        const profile = await userRepo.findStudentProfile(userRow.user_id);
        userModel = new StudentUser(userRow, profile);
      } else {
        userModel = new User(userRow);
      }

      return res.status(200).json({ user: userModel.toJSON() });
    } catch (err) {
      return res.status(500).json({ message: 'Failed to fetch user profile.' });
    }
  }
}

// Export a bound instance so 'this' is preserved when used as route handlers
const controller = new AuthController();
module.exports = {
  register: controller.register.bind(controller),
  login:    controller.login.bind(controller),
  logout:   controller.logout.bind(controller),
  me:       controller.me.bind(controller),
};
