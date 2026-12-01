import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const V21_SUPABASE_URL = 'https://rcvqtaxfgqpimfjpamau.supabase.co';
export const V21_SUPABASE_KEY = 'sb_publishable_-6hNlnI8hdS6LjzzHeELmg_HBg0jXPl';

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createClient(V21_SUPABASE_URL, V21_SUPABASE_KEY);
  }
  return cachedClient;
}
