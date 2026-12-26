import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db';

const COOKIE_NAME = 'kora_uid';
const UID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

declare global {
  namespace Express {
    interface Request {
      koraUserId: string;
    }
  }
}

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const parts = header.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

const insertUserStmt = db
  ? db.prepare('INSERT OR IGNORE INTO users (id, created_at, last_seen_at) VALUES (?, ?, ?)')
  : null;
const touchUserStmt = db
  ? db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
  : null;

export function koraSessionMiddleware(req: Request, res: Response, next: NextFunction) {
  let uid = parseCookie(req.headers.cookie, COOKIE_NAME);
  if (!uid || !UID_RE.test(uid)) {
    const headerUid = req.get('x-kora-user');
    uid = headerUid && UID_RE.test(headerUid) ? headerUid : randomUUID();
    const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(uid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${isHttps ? '; Secure' : ''}`
    );
  }

  req.koraUserId = uid;

  // Ensure user row exists cleanly in SQLite when active
  if (insertUserStmt && touchUserStmt) {
    try {
      const now = Date.now();
      const info = insertUserStmt.run(uid, now, now);
      if (info.changes === 0) {
        touchUserStmt.run(now, uid);
      }
    } catch {
      // Non-fatal if DB locked transiently
    }
  }

  next();
}

