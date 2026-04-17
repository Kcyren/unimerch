-- database/migrations/001_create_users.sql
-- Run this in the Supabase SQL Editor or via psql.
-- Creates the core users table and student_profiles table
-- with Row-Level Security (RLS) policies.

-- ─── Enable pgcrypto for uuid_generate_v4() fallback ─────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ─── ENUM types ───────────────────────────────────────────────────────────────
CREATE TYPE user_role AS ENUM (
  'student', 'class_president', 'faculty', 'employee', 'guest', 'alumni',
  'seller', 'distributor', 'finance_handler', 'inventory_handler', 'analyst',
  'cashier', 'bao', 'registrar', 'supply_office'
);

CREATE TYPE verification_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE disciplinary_status AS ENUM ('clear', 'flagged', 'suspended');

-- ─── users table ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  user_id       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(100)  NOT NULL,
  email         VARCHAR(255)  NOT NULL UNIQUE,
  password_hash VARCHAR(255)  NOT NULL,
  role          user_role     NOT NULL,
  is_verified   BOOLEAN       NOT NULL DEFAULT false,
  last_login    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Auto-update updated_at on any row change
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

CREATE TRIGGER users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ─── student_profiles table ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS student_profiles (
  user_id             UUID                 PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  student_id          VARCHAR(20)          NOT NULL UNIQUE,
  course              VARCHAR(100)         NOT NULL,
  section             VARCHAR(50)          NOT NULL,
  cor_file_url        TEXT,                -- Supabase Storage path to uploaded COR file
  verification_status verification_status  NOT NULL DEFAULT 'pending',
  rejection_reason    TEXT,               -- filled by Registrar on rejection
  disciplinary_status disciplinary_status  NOT NULL DEFAULT 'clear',
  verified_by         UUID REFERENCES users(user_id),
  verified_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ          NOT NULL DEFAULT NOW()
);

-- ─── seller_profiles table ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seller_profiles (
  user_id      UUID         PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  store_name   VARCHAR(100) NOT NULL,
  seller_type  VARCHAR(50)  NOT NULL,  -- e.g. 'master_holder', 'distributor'
  bank_details JSONB,
  royalty_rate NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ─── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_email    ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role     ON users(role);
CREATE INDEX IF NOT EXISTS idx_student_id     ON student_profiles(student_id);
CREATE INDEX IF NOT EXISTS idx_student_vstatus ON student_profiles(verification_status);

-- ─── Row-Level Security ───────────────────────────────────────────────────────
ALTER TABLE users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE seller_profiles  ENABLE ROW LEVEL SECURITY;

-- Users can only read their own row; service role (backend) bypasses RLS
CREATE POLICY "users_select_own" ON users
  FOR SELECT USING (auth.uid()::text = user_id::text);

CREATE POLICY "student_profiles_select_own" ON student_profiles
  FOR SELECT USING (auth.uid()::text = user_id::text);

-- NOTE: The backend uses the SERVICE ROLE KEY which bypasses RLS entirely.
-- These policies protect direct browser SDK access only.
