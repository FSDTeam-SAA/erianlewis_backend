import { AsyncLocalStorage } from 'async_hooks';

// Per-request context (client IP, user agent, authenticated actor).
// Lets services and model hooks (e.g. the activity log) know who is acting
// without passing `req` through every function call.
const storage = new AsyncLocalStorage();

export const requestContextMiddleware = (req, res, next) => {
  const store = {
    ip: req.ip || req.socket?.remoteAddress || null,
    userAgent: req.get('user-agent') || null,
    actor: null,
    sessionId: null,
  };
  storage.run(store, () => next());
};

export const getRequestContext = () => storage.getStore() || null;

export const setRequestActor = (user, sessionId = null) => {
  const store = storage.getStore();
  if (!store) return;
  store.actor = user
    ? {
        userId: user._id,
        email: user.email,
        name: [user.firstName, user.lastName].filter(Boolean).join(' '),
        role: user.role,
      }
    : null;
  store.sessionId = sessionId;
};

// Run a function with an explicit context (scripts, tests, cron jobs).
export const runWithContext = (store, fn) => storage.run({ ip: null, userAgent: null, actor: null, sessionId: null, ...store }, fn);
