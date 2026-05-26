import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextRequest } from "next/server";

export type JwtUser = {
  id: number;
  email: string;
  role: "admin" | "manager" | "user";
  department: string;
};

const COOKIE_NAME = "tm_token";
const FALLBACK_JWT_SECRET = "dev_insecure_jwt_secret_change_me";
let didWarnMissingSecret = false;

export function getJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (envSecret) return envSecret;

  if (!didWarnMissingSecret) {
    didWarnMissingSecret = true;
    console.warn("JWT secret env var is not set; using insecure fallback secret.");
  }

  return FALLBACK_JWT_SECRET;
}

export function signToken(user: JwtUser): string {
  return jwt.sign(user, getJwtSecret(), { expiresIn: "30d" });
}

export function verifyToken(token: string): JwtUser {
  return jwt.verify(token, getJwtSecret()) as JwtUser;
}

export function getTokenFromRequest(req: NextRequest): string | null {
  const header = req.headers.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();

  const cookie = req.cookies.get(COOKIE_NAME)?.value;
  return cookie || null;
}

export function getUserFromRequest(req: NextRequest): JwtUser | null {
  const token = getTokenFromRequest(req);
  if (!token) return null;
  try {
    return verifyToken(token);
  } catch {
    return null;
  }
}

export function cookieName(): string {
  return COOKIE_NAME;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
