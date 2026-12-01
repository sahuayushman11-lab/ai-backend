import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

let supabaseAdminClient: SupabaseClient | null = null;

/**
 * Returns a server-side Supabase client initialized with the service role key.
 * Never expose this client or key to frontend code.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (!env.isSupabaseConfigured) {
    return null;
  }
  if (!supabaseAdminClient) {
    supabaseAdminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return supabaseAdminClient;
}
