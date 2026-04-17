// src/utils/validators.js
// express-validator rule sets for register and login routes.

const { body } = require('express-validator');

const VALID_ROLES = [
  'student', 'class_president', 'faculty', 'employee',
  'seller', 'finance_handler', 'guest',
];

const STUDENT_ROLES = ['student', 'class_president'];

// ─── Register validation ──────────────────────────────────────────────────────
const registerRules = [
  body('name')
    .trim()
    .notEmpty().withMessage('Full name is required.')
    .isLength({ min: 2, max: 100 }).withMessage('Name must be 2–100 characters.'),

  body('email')
    .trim()
    .notEmpty().withMessage('Email is required.')
    .isEmail().withMessage('Please enter a valid email address.')
    .normalizeEmail(),

  body('password')
    .notEmpty().withMessage('Password is required.')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters.')
    .matches(/[A-Z]/).withMessage('Password must contain at least one uppercase letter.')
    .matches(/[0-9]/).withMessage('Password must contain at least one number.'),

  body('role')
    .notEmpty().withMessage('Role is required.')
    .isIn(VALID_ROLES).withMessage('Invalid role selected.'),

  // Student-specific fields — only required when role is student or class_president
  body('studentId')
    .if(body('role').isIn(STUDENT_ROLES))
    .trim()
    .notEmpty().withMessage('Student ID is required for student registration.')
    .isLength({ max: 20 }).withMessage('Student ID must not exceed 20 characters.'),

  body('course')
    .if(body('role').isIn(STUDENT_ROLES))
    .trim()
    .notEmpty().withMessage('Course is required for student registration.'),

  body('section')
    .if(body('role').isIn(STUDENT_ROLES))
    .trim()
    .notEmpty().withMessage('Section is required for student registration.'),
];

// ─── Login validation ─────────────────────────────────────────────────────────
const loginRules = [
  body('email')
    .trim()
    .notEmpty().withMessage('Email is required.')
    .isEmail().withMessage('Please enter a valid email address.')
    .normalizeEmail(),

  body('password')
    .notEmpty().withMessage('Password is required.'),
];

module.exports = { registerRules, loginRules };
