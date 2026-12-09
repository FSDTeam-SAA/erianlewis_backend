import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../entities/auth/auth.model.js';
import { refreshTokenSecrete } from '../core/config/config.js';
import { getRequestContext } from './requestContext.js';
import { isLoginBlockedRole, OWNER_LOGIN_DISABLED_MESSAGE } from './types.js';

// Max concurrent sessions per account; the oldest is dropped beyond this.
export const MAX_SESSIONS = 10;

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Create a new login session for `user` and return { accessToken, refreshToken }.
 * Other sessions of the same account stay valid (concurrent logins).
 */
export const createSession = async (user) => {
  // Last line of defence: no login path may open a session for an owner account.
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);
  const ctx = getRequestContext();
  const sessionId = new mongoose.Types.ObjectId();
  const payload = { _id: user._id, role: user.role, sid: sessionId.toString() };

  const accessToken  = user.generateAccessToken(payload);
  const refreshToken = user.generateRefreshToken({ ...payload, jti: crypto.randomUUID() });

  await User.updateOne(
    { _id: user._id },
    {
      $push: {
        sessions: {
          $each: [{
            _id: sessionId,
            tokenHash: hashToken(refreshToken),
            ip: ctx?.ip || null,
            userAgent: ctx?.userAgent ? String(ctx.userAgent).slice(0, 300) : null,
          }],
          $slice: -MAX_SESSIONS,
        },
      },
    }
  );

  return { accessToken, refreshToken };
};

/**
 * Rotate a refresh token. Only the session that owns this token is changed.
 * Throws 'Invalid refresh token' when the token or its session is not valid.
 */
export const rotateSession = async (refreshToken) => {
  let decoded;
  try {
    decoded = jwt.verify(refreshToken, refreshTokenSecrete);
  } catch {
    throw new Error('Invalid refresh token');
  }

  const user = await User.findById(decoded._id).select('+sessions +refreshToken');
  if (!user || user.deletedAt || user.loginEnabled === false) throw new Error('Invalid refresh token');
  if (user.accountStatus === 'suspended') throw new Error('Invalid refresh token');
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);

  const tokenHash = hashToken(refreshToken);
  const session = user.sessions.find((s) => s.tokenHash === tokenHash);

  // Tokens issued before multi-session support (single `refreshToken` field)
  const isLegacy = !session && user.refreshToken && user.refreshToken === refreshToken;
  if (!session && !isLegacy) throw new Error('Invalid refresh token');

  const sessionId = session ? session._id : new mongoose.Types.ObjectId();
  const payload = { _id: user._id, role: user.role, sid: sessionId.toString() };
  const accessToken     = user.generateAccessToken(payload);
  const newRefreshToken = user.generateRefreshToken({ ...payload, jti: crypto.randomUUID() });

  if (session) {
    await User.updateOne(
      { _id: user._id, 'sessions._id': sessionId },
      { $set: { 'sessions.$.tokenHash': hashToken(newRefreshToken), 'sessions.$.lastUsedAt': new Date() } }
    );
  } else {
    const ctx = getRequestContext();
    await User.updateOne(
      { _id: user._id },
      {
        $set: { refreshToken: '' },
        $push: {
          sessions: {
            $each: [{
              _id: sessionId,
              tokenHash: hashToken(newRefreshToken),
              ip: ctx?.ip || null,
              userAgent: ctx?.userAgent ? String(ctx.userAgent).slice(0, 300) : null,
            }],
            $slice: -MAX_SESSIONS,
          },
        },
      }
    );
  }

  return { accessToken, refreshToken: newRefreshToken };
};

/** End one session (logout on this device only). */
export const revokeSession = async (userId, sessionId) => {
  if (!sessionId) {
    // Token issued before multi-session support: clear the legacy field only.
    await User.updateOne({ _id: userId }, { $set: { refreshToken: '' } });
    return;
  }
  await User.updateOne({ _id: userId }, { $pull: { sessions: { _id: sessionId } } });
};

/** End every session of an account (deactivate, delete, password reset). */
export const revokeAllSessions = async (userId) => {
  await User.updateOne({ _id: userId }, { $set: { sessions: [], refreshToken: '' } });
};
