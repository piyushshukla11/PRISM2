// Demo credentials — hackathon build. Registered users are stored in the users table.
const EMPLOYEE_ID = 'npd570';
const PASSWORD = 'notre570';

const DEFAULT_JWT_SECRET = 'prism-hackathon-secret-key-2026';
const isProduction = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;

function jwtSecret() {
  return process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
}

if (isProduction && !process.env.JWT_SECRET) {
  console.warn('[Auth] JWT_SECRET is not set: using the public default. Set JWT_SECRET in production.');
}

const SESSION_MS = 8 * 60 * 60 * 1000;

/** Options shared by res.cookie and res.clearCookie so logout clears the same cookie. */
function cookieOptions() {
  return { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' };
}

module.exports = { EMPLOYEE_ID, PASSWORD, SESSION_MS, jwtSecret, cookieOptions };
