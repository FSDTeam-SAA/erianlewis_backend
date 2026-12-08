import rateLimit from 'express-rate-limit';

const positiveInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

// Requests allowed per IP address in each window, across the whole API.
// The old fixed limit (100 per 15 minutes) was used up by a single admin dashboard
// session, and admins in one office share an IP. Behind nginx, set TRUST_PROXY=1 so
// each visitor is counted by their own IP instead of the proxy's.
export const RATE_LIMIT_WINDOW_MINUTES = positiveInt(process.env.RATE_LIMIT_WINDOW_MINUTES, 15);
export const RATE_LIMIT_MAX = positiveInt(process.env.RATE_LIMIT_MAX, 1000);

const globalLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
  max: RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
});

const emailVerificationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => req.body.email,
});


export { globalLimiter, emailVerificationLimiter };
