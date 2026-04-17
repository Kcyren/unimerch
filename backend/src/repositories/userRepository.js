// src/repositories/userRepository.js
// Database access layer — all raw SQL for user-related queries.
// Uses parameterized queries exclusively to prevent SQL injection.

const pool = require('../config/db');

class UserRepository {
  // ── Find by email ────────────────────────────────────────────────────────
  async findByEmail(email) {
    const { rows } = await pool.query(
      'SELECT * FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    return rows[0] ?? null;
  }

  // ── Find by ID ───────────────────────────────────────────────────────────
  async findById(userId) {
    const { rows } = await pool.query(
      'SELECT * FROM users WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return rows[0] ?? null;
  }

  // ── Create base user ─────────────────────────────────────────────────────
  async create({ userId, name, email, passwordHash, role }) {
    const { rows } = await pool.query(
      `INSERT INTO users (user_id, name, email, password_hash, role, is_verified, created_at)
       VALUES ($1, $2, $3, $4, $5, false, NOW())
       RETURNING *`,
      [userId, name, email, passwordHash, role]
    );
    return rows[0];
  }

  // ── Create student profile ───────────────────────────────────────────────
  async createStudentProfile({ userId, studentId, course, section, corFileUrl }) {
    const { rows } = await pool.query(
      `INSERT INTO student_profiles
         (user_id, student_id, course, section, cor_file_url, verification_status, disciplinary_status)
       VALUES ($1, $2, $3, $4, $5, 'pending', 'clear')
       RETURNING *`,
      [userId, studentId, course, section, corFileUrl]
    );
    return rows[0];
  }

  // ── Get student profile ──────────────────────────────────────────────────
  async findStudentProfile(userId) {
    const { rows } = await pool.query(
      'SELECT * FROM student_profiles WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return rows[0] ?? null;
  }

  // ── Get seller profile ───────────────────────────────────────────────────
  async findSellerProfile(userId) {
    const { rows } = await pool.query(
      'SELECT * FROM seller_profiles WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    return rows[0] ?? null;
  }

  // ── Update last login ────────────────────────────────────────────────────
  async updateLastLogin(userId) {
    await pool.query(
      'UPDATE users SET last_login = NOW() WHERE user_id = $1',
      [userId]
    );
  }

  // ── Check if student ID already registered ───────────────────────────────
  async studentIdExists(studentId) {
    const { rows } = await pool.query(
      'SELECT 1 FROM student_profiles WHERE student_id = $1 LIMIT 1',
      [studentId]
    );
    return rows.length > 0;
  }
}

module.exports = new UserRepository();   // export singleton instance
