import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// service_role キーで接続する（RLS を通らない）。サーバー側の webhook 専用。
export function createAdminClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
