// src/services/AuthService.js
// OOP service class encapsulating all authentication business logic.
// Controllers call this; service calls repositories and Supabase.

const bcrypt        = require('bcryptjs');
const jwt           = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');

const userRepo      = require('../repositories/userRepository');
const supabase      = require('../config/supabase');
const { StudentUser, SellerUser, User } = require('../models/User');

// ─── Roles that require a student profile ────────────────────────────────────
const STUDENT_ROLES = ['student', 'class_president'];

// ─── Roles that require Registrar approval before login ──────────────────────
const ROLES_NEEDING_APPROVAL = ['student', 'class_president'];

class AuthService {

  // ── REGISTER ──────────────────────────────────────────────────────────────
  // Creates the user row, optional student profile, and uploads COR if provided.
  async register({ name, email, password, role, studentId, course, section }, corFile) {
    // 1. Check email uniqueness
    const existing = await userRepo.findByEmail(email);
    if (existing) {
      const err = new Error('An account with this email already exists.');
      err.statusCode = 409;
      throw err;
    }

    // 2. For student roles — check student ID uniqueness
    if (STUDENT_ROLES.includes(role)) {
      if (!studentId || !course || !section) {
        const err = new Error('Student ID, course, and section are required for student registration.');
        err.statusCode = 400;
        throw err;
      }
      const idTaken = await userRepo.studentIdExists(studentId);
      if (idTaken) {
        const err = new Error('This Student ID is already registered.');
        err.statusCode = 409;
        throw err;
      }
    }

    // 3. Hash password
    const passwordHash = await bcrypt.hash(password, 12);

    // 4. Generate UUID for the new user
    const userId = uuidv4();

    // 5. Create base user row
    const userRow = await userRepo.create({ userId, name, email, passwordHash, role });

    // 6. If student role — upload COR file and create student profile
    let profileRow = null;
    if (STUDENT_ROLES.includes(role)) {
      let corFileUrl = null;

      if (corFile) {
        corFileUrl = await this._uploadCorFile(userId, corFile);
      }

      profileRow = await userRepo.createStudentProfile({
        userId,
        studentId,
        course,
        section,
        corFileUrl,
      });
    }

    // 7. Build and return the appropriate User model
    const userModel = STUDENT_ROLES.includes(role)
      ? new StudentUser(userRow, profileRow)
      : new User(userRow);

    return {
      message: ROLES_NEEDING_APPROVAL.includes(role)
        ? 'Registration successful. Your account is pending Registrar approval. You will be notified once approved.'
        : 'Registration successful. You can now log in.',
      user: userModel.toJSON(),
    };
  }

  // ── LOGIN ─────────────────────────────────────────────────────────────────
  async login({ email, password }) {
    // 1. Find user by email
    const userRow = await userRepo.findByEmail(email);
    if (!userRow) {
      const err = new Error('Invalid email or password.');
      err.statusCode = 401;
      throw err;
    }

    // 2. Compare password
    const passwordMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordMatch) {
      const err = new Error('Invalid email or password.');
      err.statusCode = 401;
      throw err;
    }

    // 3. Check Registrar approval for student accounts
    if (ROLES_NEEDING_APPROVAL.includes(userRow.role)) {
      const profile = await userRepo.findStudentProfile(userRow.user_id);
      if (profile?.verification_status === 'pending') {
        const err = new Error('Your account is pending Registrar approval. Please wait for verification.');
        err.statusCode = 403;
        throw err;
      }
      if (profile?.verification_status === 'rejected') {
        const err = new Error('Your account registration was rejected. Please contact the Registrar.');
        err.statusCode = 403;
        throw err;
      }
    }

    // 4. Build user model with profile
    let userModel;
    if (STUDENT_ROLES.includes(userRow.role)) {
      const profile = await userRepo.findStudentProfile(userRow.user_id);
      userModel = new StudentUser(userRow, profile);
    } else {
      userModel = new User(userRow);
    }

    // 5. Sign JWT
    const token = this._signToken(userRow.user_id, userRow.role);

    // 6. Update last login timestamp (non-blocking)
    userRepo.updateLastLogin(userRow.user_id).catch(() => {});

    return {
      token,
      user: userModel.toJSON(),
    };
  }

  // ── PRIVATE: Sign JWT ─────────────────────────────────────────────────────
  _signToken(userId, role) {
    return jwt.sign(
      { sub: userId, role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN ?? '1h' }
    );
  }

  // ── PRIVATE: Upload COR file to Supabase Storage ──────────────────────────
  async _uploadCorFile(userId, file) {
    const ext      = file.originalname.split('.').pop();           // pdf, jpg, png
    const filePath = `cor-documents/${userId}/cor.${ext}`;

    const { error } = await supabase.storage
      .from('student-documents')                // private bucket
      .upload(filePath, file.buffer, {
        contentType: file.mimetype,
        upsert: true,
      });

    if (error) {
      const err = new Error('Failed to upload COR file. Please try again.');
      err.statusCode = 500;
      throw err;
    }

    // Return the storage path (not a public URL — access via signed URL later)
    return filePath;
  }
}

module.exports = new AuthService();   // export singleton instance
