/**
 * Give an existing user a temporary password, to pass on by phone.
 *
 * Why not email: metalrecyclingcorp.com mail goes through Barracuda, which
 * opens every link to scan it. Supabase invite/reset links work once, so the
 * scanner uses them up before the person can click.
 *
 * The password is printed here only. The app makes the person choose their own
 * at next sign-in. Two-factor setup is left alone.
 *
 * Run: ~/.local/node/bin/node scripts/temp-password.mjs someone@metalrecyclingcorp.com
 */
import { randomInt } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
try { process.loadEnvFile('.env') } catch { /* env may already be set */ }

const fail = (m) => { console.error(m); process.exit(1) }
const email = (process.argv[2] || '').trim().toLowerCase()
if (!email) fail('Usage: node scripts/temp-password.mjs <email>')
const db = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 })
if (error) fail(`Could not reach Supabase: ${error.message}`)
const user = data.users.find((u) => u.email?.toLowerCase() === email)
if (!user) fail(`No account for ${email}. Nothing changed.`)

// No look-alikes (l/1, o/0, i) so it survives being read out loud.
const pick = (chars, n) => Array.from({ length: n }, () => chars[randomInt(chars.length)]).join('')
const letters = 'abcdefghjkmnpqrstuvwxyz'
const password = `Mrc-${pick(letters, 4)}-${pick('23456789', 4)}-${pick(letters, 4)}`

const up = await db.auth.admin.updateUserById(user.id, {
  password, email_confirm: true, user_metadata: { ...user.user_metadata, must_set_password: true },
})
if (up.error) fail(`Failed: ${up.error.message}`)
const { data: role } = await db.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()

console.log(`
  Email:              ${email}
  Role:               ${role?.role ?? 'NONE - they cannot see anything until a role is assigned'}
  Temporary password: ${password}

Read it to them over the phone. They choose their own password when they sign in.
`)
