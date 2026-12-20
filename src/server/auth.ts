import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users, roles, deliveryTeamMembers, auditLogs } from '../db/schema.ts';

export type AppRole = 'ADMIN' | 'FLEET_MANAGER' | 'DELIVERY_MEMBER';

export interface SessionUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: AppRole;
  fleetId: number | null;
  teamMemberId: number | null;
  emailVerified: boolean;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  authUser?: SessionUser;
}

// Ephemeral fallback avoids committing secrets; set SESSION_SECRET in production
const SESSION_SECRET =
  process.env['SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_SECONDS = 60 * 60 * 8; // 8 hours

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

interface TokenPayload {
  sub: number;
  uid: string;
  email: string;
  role: AppRole;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function base64UrlDecode(input: string): Buffer {
  const pad = 4 - (input.length % 4);
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/') + (pad < 4 ? '='.repeat(pad) : '');
  return Buffer.from(normalized, 'base64');
}

export function signSessionToken(user: {
  id: number;
  uid: string;
  email: string;
  role: AppRole;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    } satisfies TokenPayload),
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(signingInput).digest();
    const providedSig = base64UrlDecode(sigB64);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;
    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as TokenPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function loadSessionUserByUid(uid: string): Promise<SessionUser | null> {
  try {
    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        fullName: users.fullName,
        roleName: roles.name,
        fleetId: users.fleetId,
        emailVerified: users.emailVerified,
        isActive: users.isActive,
        teamMemberId: deliveryTeamMembers.id,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .leftJoin(deliveryTeamMembers, eq(deliveryTeamMembers.userId, users.id))
      .where(eq(users.uid, uid))
      .limit(1);

    const row = rows[0];
    if (!row || !row.isActive) return null;
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      fullName: row.fullName,
      role: row.roleName as AppRole,
      fleetId: row.fleetId,
      teamMemberId: row.teamMemberId ?? null,
      emailVerified: row.emailVerified,
      isActive: row.isActive,
    };
  } catch (error) {
    console.error('Failed to load session user:', error);
    return null;
  }
}

export async function ensureRoleId(roleName: AppRole): Promise<number> {
  const existing = await db.select().from(roles).where(eq(roles.name, roleName)).limit(1);
  if (existing[0]) return existing[0].id;
  const descriptions: Record<AppRole, string> = {
    ADMIN: 'Full platform administrator access across all fleets, charging stations, and users.',
    FLEET_MANAGER: 'Regional fleet operations manager scoped to assigned fleet and delivery team.',
    DELIVERY_MEMBER: 'Driver/delivery team account restricted to personal deliveries and assigned vehicle.',
  };
  const inserted = await db
    .insert(roles)
    .values({ name: roleName, description: descriptions[roleName] })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0].id;
  const retry = await db.select().from(roles).where(eq(roles.name, roleName)).limit(1);
  return retry[0].id;
}

export async function authenticateTokenString(token: string): Promise<SessionUser | null> {
  // 1. Check server-signed session token first
  const localPayload = verifySessionToken(token);
  if (localPayload) {
    return loadSessionUserByUid(localPayload.uid);
  }

  // 2. Otherwise verify Firebase ID token cryptographically via Google public certs
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    if (!email) return null;

    let user = await loadSessionUserByUid(decoded.uid);
    if (!user) {
      // Check if an existing user matches this email (link Firebase UID)
      const byEmail = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (byEmail[0]) {
        await db
          .update(users)
          .set({
            uid: decoded.uid,
            emailVerified: decoded.email_verified ?? byEmail[0].emailVerified,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.id, byEmail[0].id));
        user = await loadSessionUserByUid(decoded.uid);
      } else {
        // Default first Firebase Google user or matching owner email to ADMIN
        const existingUsers = await db.select({ id: users.id }).from(users).limit(1);
        const defaultRole: AppRole =
          existingUsers.length === 0 || email === 'molliagrawal05@gmail.com'
            ? 'ADMIN'
            : 'DELIVERY_MEMBER';
        const roleId = await ensureRoleId(defaultRole);
        const displayName = decoded.name || email.split('@')[0];
        await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email,
            fullName: displayName,
            roleId,
            emailVerified: decoded.email_verified ?? true,
            isActive: true,
            lastLoginAt: new Date(),
          })
          .onConflictDoUpdate({
            target: users.email,
            set: { uid: decoded.uid, lastLoginAt: new Date(), updatedAt: new Date() },
          });
        user = await loadSessionUserByUid(decoded.uid);
      }
    }
    return user;
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is missing.' });
    return;
  }
  const user = await authenticateTokenString(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.authUser = user;
  next();
}

export function requireRole(...allowed: AppRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowed.includes(req.authUser.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

export async function logAudit(params: {
  actor?: SessionUser | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actor?.id ?? null,
      actorEmail: params.actor?.email ?? 'system',
      actorRole: params.actor?.role ?? 'SYSTEM',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : null,
      metadataJson: params.metadata ?? {},
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(24).toString('hex');
}
