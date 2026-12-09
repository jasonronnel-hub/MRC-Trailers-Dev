/**
 * Create an account and give it a role. No email is sent (see temp-password.mjs
 * for why). Afterwards run temp-password.mjs to get a password to read out.
 *
 * Run: ~/.local/node/bin/node scripts/add-user.mjs someone@metalrecyclingcorp.com admin
 */
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
try { process.loadEnvFile('.env') } catch { /* env may already be set */ }

const ROLES = ['admin', 'accounting', 'sales', 'logistics', 'office', 'readonly']
const fail = (m) => { console.error(m); process.exit(1) }
const email = (process.argv[2] || '').trim().toLowerCase()
const role = (process.argv[3] || '').trim().toLowerCase()
if (!email || !ROLES.includes(role)) fail(`Usage: node scripts/add-user.mjs <email> <${ROLES.join('|')}>`)
const db = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const list = await db.auth.admin.listUsers({ perPage: 1000 })
if (list.error) fail(`Could not reach Supabase: ${list.error.message}`)
let user = list.data.users.find((u) => u.email?.toLowerCase() === email)
if (!user) {
  // Unusable random password; temp-password.mjs sets the one they sign in with.
  const made = await db.auth.admin.createUser({
    email, password: randomBytes(24).toString('base64url'), email_confirm: true,
    user_metadata: { must_set_password: true },
  })
  if (made.error) fail(`Could not create the account: ${made.error.message}`)
  user = made.data.user
  console.log(`Created account for ${email}.`)
} else console.log(`${email} already has an account. Setting the role only.`)

const set = await db.from('user_roles').upsert({ user_id: user.id, role }, { onConflict: 'user_id' })
if (set.error) fail(`Account exists but the role was not set: ${set.error.message}`)
console.log(`Role: ${role}\nNext: node scripts/temp-password.mjs ${email}`)
