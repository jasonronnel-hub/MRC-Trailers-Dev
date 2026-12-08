/**
 * Let one person skip the two-factor setup screen for a limited time.
 *
 * Stored in app_metadata, which only the service key can write, so nobody can
 * grant it to themselves. It expires by itself. Someone who already has an
 * authenticator set up is still asked for the code.
 *
 *   node scripts/mfa-exempt.mjs someone@metalrecyclingcorp.com        until 11:59 pm today
 *   node scripts/mfa-exempt.mjs someone@metalrecyclingcorp.com off    require it again now
 */
import { createClient } from '@supabase/supabase-js'
try { process.loadEnvFile('.env') } catch { /* env may already be set */ }

const fail = (m) => { console.error(m); process.exit(1) }
const [emailArg, mode] = process.argv.slice(2)
const email = (emailArg || '').trim().toLowerCase()
if (!email || (mode && mode !== 'off')) fail('Usage: node scripts/mfa-exempt.mjs <email> [off]')
const db = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 })
if (error) fail(`Could not reach Supabase: ${error.message}`)
const user = data.users.find((u) => u.email?.toLowerCase() === email)
if (!user) fail(`No account for ${email}. Nothing changed.`)

let until = null
if (mode !== 'off') { const d = new Date(); d.setHours(23, 59, 0, 0); until = d }
const up = await db.auth.admin.updateUserById(user.id, { app_metadata: { mfa_exempt_until: until?.toISOString() ?? null } })
if (up.error) fail(`Failed: ${up.error.message}`)
console.log(until
  ? `${email} can skip two-factor setup until ${until.toLocaleString()}.`
  : `${email} must set up two-factor again (at their next page load).`)
