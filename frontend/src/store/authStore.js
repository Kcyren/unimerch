// src/store/authStore.js
// Zustand global store for authentication state.
// Token is kept in memory only — never written to localStorage.

import { create } from 'zustand';
import { logoutUser } from '@/api/authApi';

const useAuthStore = create((set, get) => ({
  // ── State ────────────────────────────────────────────────────────────────
  user:  null,      // user object from API (userId, name, email, role, ...)
  token: null,      // JWT string — in memory only
  isAuthenticated: false,
  isLoading: false,

  // ── Actions ──────────────────────────────────────────────────────────────

  // Called after successful login
  setAuth: (user, token) => set({
    user,
    token,
    isAuthenticated: true,
    isLoading: false,
  }),

  // Called on logout or 401 interception
  logout: async () => {
    try { await logoutUser(); } catch (_) { /* ignore */ }
    set({ user: null, token: null, isAuthenticated: false });
  },

  setLoading: (isLoading) => set({ isLoading }),

  // Helper: check if the current user has one of the given roles
  hasRole: (...roles) => roles.includes(get().user?.role),
}));

export default useAuthStore;
