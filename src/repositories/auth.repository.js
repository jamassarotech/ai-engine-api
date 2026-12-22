const { pool } = require("../db/connection");
const logger = require("../utils/logger");
const { DatabaseError } = require("../utils/errors");

async function run(label, fn) {
  try {
    return await fn();
  } catch (error) {
    logger.error(`Auth repository: ${label} failed`, { error: error.message });
    throw new DatabaseError(`Failed to ${label}`, error);
  }
}

const createLoginToken = (tokenHash, email, ttlMinutes) =>
  run("create login token", () =>
    pool.query(
      `INSERT INTO login_tokens (token_hash, email, expires_at)
       VALUES ($1, $2, NOW() + ($3 || ' minutes')::interval)`,
      [tokenHash, email, String(ttlMinutes)],
    ));

/** Atomically marks a valid, unused, unexpired token as used. Returns its email or null. */
const consumeLoginToken = (tokenHash) =>
  run("consume login token", async () => {
    const { rows } = await pool.query(
      `UPDATE login_tokens SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING email`,
      [tokenHash],
    );
    return rows[0] ? rows[0].email : null;
  });

const findOrCreateUser = (email) =>
  run("find or create user", async () => {
    const { rows } = await pool.query(
      `INSERT INTO users (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id, email, created_at`,
      [email],
    );
    return rows[0];
  });

const createSession = (tokenHash, userId, ttlDays) =>
  run("create session", () =>
    pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + ($3 || ' days')::interval)`,
      [tokenHash, userId, String(ttlDays)],
    ));

const findUserBySession = (tokenHash) =>
  run("look up session", async () => {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [tokenHash],
    );
    return rows[0] || null;
  });

const deleteSession = (tokenHash) =>
  run("delete session", () => pool.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]));

const userExists = (id) =>
  run("check user", async () => {
    const { rows } = await pool.query("SELECT 1 FROM users WHERE id = $1", [id]);
    return rows.length > 0;
  });

/** Moves the anonymous browser's history onto the account. Never touches another account's rows. */
const claimAnonymousHistory = (anonymousUserId, userId) =>
  run("claim anonymous history", async () => {
    const { rowCount } = await pool.query(
      `UPDATE queries SET user_id = $2
       WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM users WHERE id::text = $1)`,
      [anonymousUserId, userId],
    );
    return rowCount;
  });

module.exports = {
  createLoginToken, consumeLoginToken, findOrCreateUser, createSession,
  findUserBySession, deleteSession, userExists, claimAnonymousHistory,
};
