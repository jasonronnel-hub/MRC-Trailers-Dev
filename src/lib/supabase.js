import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — copy .env.example to .env')
}

// Invite and password-reset emails land here with the session in the URL hash.
// Read it BEFORE createClient consumes it. Remembered for the tab so a reload
// or the two-factor step in between doesn't lose the "choose a password" step.
const hash = new URLSearchParams(window.location.hash.slice(1))
if (['invite', 'recovery'].includes(hash.get('type'))) sessionStorage.setItem('mrc.setPassword', '1')
export const linkError = hash.get('error_description')   // expired or already-used link
export const needsPassword = () => sessionStorage.getItem('mrc.setPassword') === '1'
export const passwordChosen = () => sessionStorage.removeItem('mrc.setPassword')

export const supabase = createClient(url, anonKey)

// Always clears the local session, even if the server-side revocation fails
// (e.g. the auth user was deleted while a session was still stored).
export async function signOut() {
  passwordChosen()
  try { await supabase.auth.signOut({ scope: 'local' }) } catch { /* session already gone */ }
}
