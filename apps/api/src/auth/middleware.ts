import type { NextFunction, Request, Response } from "express";
import type Database from "better-sqlite3";
import { getUserBySessionToken, type AuthUser } from "./service.js";

export const SESSION_COOKIE_NAME = "docvault_session";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      user?: AuthUser;
    }
  }
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  expiresAt: string,
  isProd: boolean,
): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    expires: new Date(expiresAt),
    path: "/",
  });
}

export function clearSessionCookie(res: Response, isProd: boolean): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
  });
}

/** Authenticates via the session cookie and attaches `req.userId` + `req.user`. */
export function requireUser(db: Database.Database) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken !== "string" || rawToken.length === 0) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const user = getUserBySessionToken(db, rawToken);
    if (!user) {
      res.status(401).json({ error: "Invalid or expired session" });
      return;
    }

    req.userId = user.id;
    req.user = user;
    next();
  };
}
