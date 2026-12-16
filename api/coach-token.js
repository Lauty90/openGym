/* A static bearer for one profile (docs/COACH_API.md, docs/RAILWAY.md).
   COACH_API_TOKEN unset: coachFromBearer returns null and the token routes behave as before.
   The value is compared in constant time and is never written to a log. */
import crypto from 'node:crypto';

// What the coach may do: read training, and change the plan. Logging a session stays with a
// passkey or a Settings token that was given Workouts at Change directly.
export const COACH_SCOPES = {
  workouts: 'view',
  plans: 'apply',
  bodyweight: 'view',
  measurements: 'view',
  notes: 'view',
};

export function coachToken() {
  return String(process.env.COACH_API_TOKEN || '').trim();
}

/** Constant-time compare of the SHA-256 of both strings, so a length check cannot
 *  leak how long the secret is. The same function is in mcp/src/tokens-equal.js
 *  (that image does not contain this file). False when `expected` is empty. */
export function tokensEqual(presented, expected) {
  const exp = String(expected ?? '');
  if (exp.length === 0) return false;
  const ha = crypto.createHash('sha256').update(String(presented ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(exp, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** The profile the coach token acts as: COACH_UID, otherwise the only profile, otherwise the earliest. */
export function resolveCoachUser(users, uid = process.env.COACH_UID) {
  const list = (users || []).filter(u => u && typeof u.id === 'string' && !u.disabled);
  const want = String(uid || '').trim();
  if (want) return list.find(u => u.id === want) || null;
  if (list.length === 1) return list[0];
  if (!list.length) return null;
  return list.slice().sort((a, b) => String(a.created || '').localeCompare(String(b.created || '')) || a.id.localeCompare(b.id))[0];
}

/**
 * null: this is not the coach token (the ogt_ path still runs).
 * { error }: it matched, and there is no usable profile.
 * { user, row }: accept it as that profile. `row` is not stored.
 */
export function coachFromBearer(presented, users) {
  const expected = coachToken();
  if (!expected || !tokensEqual(presented, expected)) return null;
  const user = resolveCoachUser(users);
  if (!user) return { error: 'coach-no-profile' };
  return {
    user,
    row: {
      id: 'coach-env', userId: user.id, name: 'Coach', scopes: { ...COACH_SCOPES },
      exp: null, sv: user.sv || 0, ephemeral: true,
    },
  };
}
