import express from 'express';
import { registerTraining } from './training.js';
import { registerSettings } from './settings.js';
import { OAuth2Client } from 'google-auth-library';
import pg from 'pg';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const app = express();
const env = process.env;
const base = new URL(env.APP_URL || (env.VERCEL_PROJECT_PRODUCTION_URL
  ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL : 'http://localhost:3000'));
const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const secure = base.protocol === 'https:';
const cookiePrefix = secure ? '__Host-op-' : 'op-';
const cookieOptions = { secure, httpOnly: true, sameSite: 'lax', path: '/' };
const admins = new Set((env.ADMIN_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
const db = env.DATABASE_URL ? new pg.Pool({
  connectionString: env.DATABASE_URL, max: 3, connectionTimeoutMillis: 5000
}) : null;
if (db) db.on('error', error => console.error('Database pool error', error.code || error.name));

const authReady = Boolean(db && (env.APP_SECRET || '').length >= 32);
const googleReady = authReady && Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
let firebase = null;
if (authReady && env.FIREBASE_WEB_CONFIG) {
  try {
    const { apiKey, projectId, authDomain, appId } = JSON.parse(env.FIREBASE_WEB_CONFIG);
    if (apiKey && appId && /^[a-z0-9-]+$/.test(projectId) && authDomain === projectId + '.firebaseapp.com')
      firebase = { apiKey, projectId, authDomain, appId };
  } catch { console.error('Invalid Firebase web configuration'); }
}
const emailReady = authReady && Boolean(env.RECAPTCHA_SITE_KEY && env.RECAPTCHA_SECRET_KEY && env.RESEND_API_KEY && env.MAIL_FROM);
const google = googleReady ? new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, new URL('/api/google/callback', base).href) : null;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const random = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('base64url');
const mac = value => createHmac('sha256', env.APP_SECRET).update(value).digest('base64url');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const cookie = (req, name) => req.headers.cookie?.split(';').map(part => part.trim())
  .find(part => part.startsWith(cookiePrefix + name + '='))?.slice(cookiePrefix.length + name.length + 1);
const setCookie = (res, name, value, maxAge) => res.cookie(cookiePrefix + name, value, { ...cookieOptions, maxAge });
const clearCookie = (res, name) => res.clearCookie(cookiePrefix + name, cookieOptions);

function requireService(ready) {
  if (!ready) throw new RequestError(503, 'Account services are still being configured.');
}

function normalizeEmail(value) {
  let email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /[\x00-\x20\x7f]/.test(email)) {
    throw new RequestError(400, 'Enter a valid email address.');
  }
  const [local, domain] = email.split('@');
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    email = local.split('+')[0].replaceAll('.', '') + '@gmail.com';
    if (!/^[a-z0-9]+@gmail\.com$/.test(email)) throw new RequestError(400, 'Enter a valid Gmail address.');
  }
  return email;
}

function readProfile(body) {
  const name = key => {
    const value = typeof body[key] === 'string' ? body[key].trim().normalize('NFC') : '';
    if (value.length > 100 || /[\p{Cc}]/u.test(value)) throw new RequestError(400, 'Each name must be 100 characters or fewer.');
    return value;
  };
  const firstName = name('firstName');
  const middleName = body.noMiddle === true ? null : name('middleName');
  const lastName = name('lastName');
  if (!firstName || middleName === '' || !lastName) {
    throw new RequestError(400, 'Enter each name or select “I don’t have a middle name.”');
  }
  const birthDate = body.birthDate;
  if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    throw new RequestError(400, 'Enter a valid birthdate.');
  }
  const parsed = new Date(birthDate);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== birthDate ||
      birthDate < '1900-01-01' || birthDate > new Date().toISOString().slice(0, 10)) {
    throw new RequestError(400, 'Enter a valid birthdate.');
  }
  return { firstName, middleName, lastName, birthDate };
}

async function session(req) {
  const token = cookie(req, 'session');
  if (!authReady || !validToken(token)) return null;
  const result = await db.query(`
    SELECT m.id, m.email, m.first_name, m.middle_name, m.last_name,
           m.birth_date::text AS birth_date, s.via_google
    FROM sessions s JOIN members m ON m.id = s.member_id
    WHERE s.token_hash = $1 AND s.expires_at > now()`, [hash(token)]);
  return result.rows[0] || null;
}

function isAdmin(user) {
  return Boolean(user?.via_google && user.birth_date && admins.has(user.email));
}

async function startSession(client, req, memberId, viaGoogle) {
  const token = random();
  const previous = cookie(req, 'session');
  if (validToken(previous)) await client.query('DELETE FROM sessions WHERE token_hash = $1', [hash(previous)]);
  await client.query(`INSERT INTO sessions (token_hash, member_id, via_google, expires_at)
    VALUES ($1, $2, $3, now() + interval '7 days')`, [hash(token), memberId, viaGoogle]);
  return token;
}

function setSession(res, token) {
  setCookie(res, 'session', token, 7 * 24 * 60 * 60 * 1000);
}

async function limit(key, maximum, minutes) {
  const result = await db.query(`
    INSERT INTO rate_limits (key, count, expires_at)
    VALUES ($1, 1, now() + make_interval(mins => $2))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.expires_at <= now() THEN 1 ELSE LEAST(rate_limits.count + 1, $3 + 1) END,
      expires_at = CASE WHEN rate_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE rate_limits.expires_at END
    RETURNING count`, [mac(key), minutes, maximum]);
  if (result.rows[0].count > maximum) throw new RequestError(429, 'Too many attempts. Please try again later.');
}

async function removeExpired() {
  for (const table of ['email_challenges', 'sessions', 'rate_limits']) {
    await db.query('DELETE FROM ' + table + ' WHERE expires_at <= now()');
  }
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://apis.google.com; frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ " + (firebase ? 'https://' + firebase.authDomain : '') + "; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://www.google.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  });
  next();
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method === 'POST' && (req.get('Origin') !== base.origin || !req.is('application/json'))) {
    return res.status(403).json({ error: 'Please open OceanPearl from its main address and try again.' });
  }
  next();
}, express.json({ limit: '384kb' }));

app.get('/api/config', (req, res) => res.json({
  firebase, google: googleReady || Boolean(firebase), email: emailReady, siteKey: emailReady ? env.RECAPTCHA_SITE_KEY : null
}));

app.get('/api/me', async (req, res) => {
  const user = await session(req);
  if (!user) return res.json({ user: null });
  res.json({ user: {
    email: user.email, firstName: user.first_name || '', middleName: user.middle_name || '',
    lastName: user.last_name || '', birthDate: user.birth_date || '', admin: isAdmin(user)
  } });
});

app.get('/api/google/start', (req, res) => {
  if (!googleReady) return res.redirect('/?status=setup');
  const state = random();
  const verifier = random();
  setCookie(res, 'google', state + '.' + verifier, 10 * 60 * 1000);
  res.redirect(google.generateAuthUrl({
    scope: ['openid', 'email', 'profile'], state, nonce: state,
    prompt: 'select_account', code_challenge: hash(verifier), code_challenge_method: 'S256'
  }));
});

app.get('/api/google/callback', async (req, res) => {
  const [state, verifier] = (cookie(req, 'google') || '').split('.');
  clearCookie(res, 'google');
  if (!googleReady || !validToken(state) || !validToken(verifier) || !equal(state, req.query.state)
      || typeof req.query.code !== 'string') return res.redirect('/?status=google');
  let payload;
  try {
    const { tokens } = await google.getToken({ code: req.query.code, codeVerifier: verifier });
    const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    return res.redirect('/?status=google');
  }
  if (!payload?.sub || payload.email_verified !== true || !equal(state, payload.nonce)) {
    return res.redirect('/?status=google');
  }
  if (!/@gmail\.com$/i.test(payload.email || '')) return res.redirect('/?status=gmail');
  await signInGoogle(req, res, payload);
  res.redirect('/account');
});

const verifier = new OAuth2Client();
let certCache;
async function verifyFirebase(token) {
  const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw Error();
  if (!certCache || certCache.until <= Date.now()) {
    const response = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error();
    const ttl = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 60);
    certCache = { keys: await response.json(), until: Date.now() + ttl * 1000 };
  }
  if (!Object.hasOwn(certCache.keys, header.kid)) throw Error();
  const ticket = await verifier.verifySignedJwtWithCertsAsync(token, certCache.keys, firebase.projectId,
    ['https://securetoken.google.com/' + firebase.projectId]);
  const claims = ticket.getPayload();
  const now = Date.now() / 1000;
  const sub = claims.firebase?.identities?.['google.com']?.[0];
  if (!claims.sub || claims.sub.length > 128 || claims.email_verified !== true ||
      claims.firebase?.sign_in_provider !== 'google.com' || typeof sub !== 'string' || !sub ||
      !Number.isFinite(claims.auth_time) || claims.auth_time < now - 300 || claims.auth_time > now + 60 ||
      claims.exp <= now || claims.iat > now + 60) throw Error();
  return { sub, email: claims.email };
}

app.post('/api/google/firebase', async (req, res) => {
  requireService(firebase);
  let identity;
  try {
    identity = await verifyFirebase(req.body?.idToken);
  } catch {
    throw new RequestError(401, 'Google sign-in expired or failed. Please try again.');
  }
  if (!/@gmail\.com$/i.test(identity.email || '')) throw new RequestError(403, 'Choose a Gmail account.');
  await limit('google:' + identity.sub, 30, 10);
  await signInGoogle(req, res, { ...identity,
    given_name: typeof req.body.firstName === 'string' ? req.body.firstName : '',
    family_name: typeof req.body.lastName === 'string' ? req.body.lastName : '' });
  res.json({ ok: true });
});

async function signInGoogle(req, res, payload) {
  const email = normalizeEmail(payload.email);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM members WHERE google_sub = $1', [payload.sub]);
    let member = existing.rows[0];
    if (!member) {
      const linked = await client.query(`
        INSERT INTO members (email, google_sub, first_name, last_name) VALUES ($1, $2, $3, $4)
        ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub
        WHERE members.google_sub IS NULL OR members.google_sub = EXCLUDED.google_sub
        RETURNING id`, [email, payload.sub, payload.given_name?.slice(0, 100) || null, payload.family_name?.slice(0, 100) || null]);
      member = linked.rows[0];
    }
    if (!member) {
      throw new RequestError(409, 'This account is already linked.');
    }
    const token = await startSession(client, req, member.id, true);
    await client.query('COMMIT');
    setSession(res, token);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

app.post('/api/email/start', async (req, res) => {
  requireService(emailReady);
  const body = req.body || {};
  const email = normalizeEmail(body.email);
  if (body.mode !== 'register' && body.mode !== 'signin') throw new RequestError(400, 'Choose how to continue.');
  const profile = body.mode === 'register' ? readProfile(body) : null;
  if (typeof body.captcha !== 'string' || !body.captcha || body.captcha.length > 5000) {
    throw new RequestError(400, 'Complete the “I’m not a robot” check.');
  }
  const result = await fetch('https://www.google.com/recaptcha/api/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.RECAPTCHA_SECRET_KEY, response: body.captcha }),
    signal: AbortSignal.timeout(7000)
  });
  const check = await result.json();
  if (!result.ok || !check.success || check.hostname !== base.hostname) {
    throw new RequestError(400, 'The robot check expired or could not be verified. Please try again.');
  }
  const ip = req.get('x-vercel-forwarded-for')?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  await limit('ip:' + ip, 20, 60);
  await limit('email:' + email, 4, 30);
  await removeExpired();

  const id = random();
  const code = String(randomInt(100000, 1000000));
  await db.query(`INSERT INTO email_challenges (id, email, code_hash, profile, expires_at)
    VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`, [id, email, mac(id + ':' + code), profile]);
  try {
    const delivery = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({
        from: env.MAIL_FROM, to: [email], subject: 'Your OceanPearl verification code',
        text: 'Your OceanPearl verification code is ' + code + '. It expires in 10 minutes. If you did not request a code, you can ignore this email.'
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!delivery.ok) throw new Error('Email provider declined the send');
  } catch {
    await db.query('DELETE FROM email_challenges WHERE id = $1', [id]);
    throw new RequestError(503, 'We couldn’t send a verification code. Please try again later.');
  }
  const previous = cookie(req, 'email');
  if (validToken(previous)) await db.query('DELETE FROM email_challenges WHERE id = $1', [previous]);
  setCookie(res, 'email', id, 10 * 60 * 1000);
  res.json({ ok: true });
});

app.post('/api/email/verify', async (req, res) => {
  requireService(emailReady);
  const id = cookie(req, 'email');
  const code = req.body?.code;
  const invalid = 'That code is incorrect or has expired. Check the code or request a new one.';
  if (!validToken(id) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new RequestError(400, invalid);
  const client = await db.connect();
  let token;
  let needsRegistration = false;
  try {
    await client.query('BEGIN');
    const { rows: [challenge] } = await client.query(`
      UPDATE email_challenges SET attempts = attempts + 1
      WHERE id = $1 AND attempts < 5 AND expires_at > now()
      RETURNING email, code_hash, profile`, [id]);
    if (challenge && equal(challenge.code_hash, mac(id + ':' + code))) {
      await client.query('DELETE FROM email_challenges WHERE id = $1', [id]);
      if (challenge.profile) {
        const { firstName, middleName, lastName, birthDate } = challenge.profile;
        await client.query(`INSERT INTO members (email, first_name, middle_name, last_name, birth_date)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING`,
        [challenge.email, firstName, middleName, lastName, birthDate]);
      }
      const { rows: [member] } = await client.query('SELECT id FROM members WHERE email = $1', [challenge.email]);
      if (member) token = await startSession(client, req, member.id, false);
      else needsRegistration = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (!token) {
    if (needsRegistration) {
      clearCookie(res, 'email');
      return res.status(404).json({ error: 'No account exists for this email. Create an account to continue.' });
    }
    throw new RequestError(400, invalid);
  }
  clearCookie(res, 'email');
  setSession(res, token);
  res.json({ ok: true });
});

app.post('/api/profile', async (req, res) => {
  const user = await session(req);
  if (!user) throw new RequestError(401, 'Sign in to complete your profile.');
  const { firstName, middleName, lastName, birthDate } = readProfile(req.body || {});
  await db.query(`UPDATE members SET first_name = $1, middle_name = $2, last_name = $3, birth_date = $4
    WHERE id = $5 AND birth_date IS NULL`, [firstName, middleName, lastName, birthDate, user.id]);
  res.json({ ok: true });
});

app.get('/api/admin/members', async (req, res) => {
  const user = await session(req);
  if (!user) throw new RequestError(401, 'Sign in with your admin Google account.');
  if (!isAdmin(user)) throw new RequestError(403, 'This account does not have admin access.');
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const page = Number(req.query.page || 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw new RequestError(400, 'Invalid page.');
  const { rows } = await db.query(`SELECT email, first_name, middle_name, last_name,
    birth_date::text AS birth_date, verified_at, (google_sub IS NOT NULL) AS google
    FROM members WHERE birth_date IS NOT NULL AND
    strpos(lower(concat_ws(' ', first_name, middle_name, last_name, email)), lower($1)) > 0
    ORDER BY created_at DESC, id DESC LIMIT 26 OFFSET $2`, [q, (page - 1) * 25]);
  res.json({ members: rows.slice(0, 25), next: rows.length > 25 });
});

app.post('/api/logout', async (req, res) => {
  const token = cookie(req, 'session');
  if (db && validToken(token)) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  clearCookie(res, 'session');
  clearCookie(res, 'email');
  res.json({ ok: true });
});

const { member, uuid } = registerTraining(app, { db, session, isAdmin, RequestError });
registerSettings(app, { db, member, readProfile, uuid, RequestError });

app.use('/api', (req, res) => res.status(404).json({ error: 'Page not found.' }));
app.use(express.static(publicDir, { index: false }));
app.get(['/', '/account', '/admin', '/courses', '/settings'], (req, res) => res.sendFile(publicDir + 'index.html'));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
  if ([400, 413].includes(error.status)) return res.status(error.status).json({ error: 'Invalid request.' });
  console.error('Request failed', error.code || error.name);
  res.status(503).json({ error: 'OceanPearl is temporarily unavailable. Try again later.' });
});

app.listen(Number(env.PORT || 3000));
export default app;
