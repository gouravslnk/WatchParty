import jwt from "jsonwebtoken";
import { ENV } from "../config/env.js";
import { ROLES } from "../config/constants.js";
import { logger } from "../utils/logger.js";

/**
 * Generate a cryptographically signed JWT for room host privileges
 */
export function signHostToken({ roomCode, username }) {
  const payload = {
    roomCode,
    username,
    role: ROLES.HOST,
  };

  return jwt.sign(payload, ENV.JWT_SECRET, {
    expiresIn: ENV.JWT_EXPIRY,
  });
}

/**
 * Verify a host JWT and return its decoded payload if valid for roomCode and optional username
 */
export function decodeVerifiedHostToken(token, expectedRoomCode, expectedUsername = null) {
  if (!token || typeof token !== "string") return null;

  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET);
    if (!decoded || typeof decoded !== "object") return null;
    if (decoded.roomCode !== expectedRoomCode) return null;
    if (decoded.role !== ROLES.HOST) return null;
    if (typeof decoded.username !== "string" || !decoded.username.trim()) return null;
    if (expectedUsername && decoded.username.trim().toLowerCase() !== expectedUsername.trim().toLowerCase()) {
      return null;
    }
    return decoded;
  } catch (err) {
    logger.debug(`Token JWT verification failed: ${err.message}`);
    return null;
  }
}

/**
 * Verify a given host token against roomCode and optional username
 */
export function verifyHostToken(token, expectedRoomCode, expectedUsername = null) {
  return Boolean(decodeVerifiedHostToken(token, expectedRoomCode, expectedUsername));
}
