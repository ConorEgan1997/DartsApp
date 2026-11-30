// Public Supabase connection details. The publishable key is designed to be public:
// access is controlled by the row-level security rules in supabase/migrations.
// VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (e.g. in .env.local) override these.
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || 'https://olyhzetqpuyynmafqsfh.supabase.co';
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || 'sb_publishable_4V3Pa_RSfHGeEhKMlbcw4w_MU2_Jk1w';
