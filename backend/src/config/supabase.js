// src/config/supabase.js
// Supabase admin client — used for Storage signed URLs and Auth admin operations.
// Uses the SERVICE ROLE key — never expose this on the frontend.

const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

module.exports = supabase;
