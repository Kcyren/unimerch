// src/api/authApi.js
// All API call functions related to authentication.
// Uses FormData for register (multipart) and JSON for login.

import apiClient from './axiosClient';

// ── Register ──────────────────────────────────────────────────────────────────
// Sends multipart/form-data because the COR file is included.
export const registerUser = async (formData, corFile) => {
  const payload = new FormData();
  payload.append('name',     formData.name);
  payload.append('email',    formData.email);
  payload.append('password', formData.password);
  payload.append('role',     formData.role);

  // Student-specific fields
  if (formData.studentId) payload.append('studentId', formData.studentId);
  if (formData.course)    payload.append('course',    formData.course);
  if (formData.section)   payload.append('section',   formData.section);

  // COR file — field name must match multer config ('corFile')
  if (corFile) payload.append('corFile', corFile);

  const response = await apiClient.post('/auth/register', payload, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};

// ── Login ─────────────────────────────────────────────────────────────────────
export const loginUser = async ({ email, password }) => {
  const response = await apiClient.post('/auth/login', { email, password });
  return response.data;
};

// ── Logout ────────────────────────────────────────────────────────────────────
export const logoutUser = async () => {
  const response = await apiClient.post('/auth/logout');
  return response.data;
};

// ── Get current user ──────────────────────────────────────────────────────────
export const getCurrentUser = async () => {
  const response = await apiClient.get('/auth/me');
  return response.data;
};
