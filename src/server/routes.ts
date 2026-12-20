import { Router, type Response } from 'express';
import { z } from 'zod';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  roles,
  fleets,
  users,
  deliveryTeamMembers,
  vehicles,
  deliveryOrders,
  vehicleAssignments,
  chargingStations,
  chargingSlots,
  chargingSchedules,
  routePredictions,
  energyPredictions,
  aiRecommendations,
  notifications,
  deliveryStatusHistory,
  vehicleMaintenance,
  auditLogs,
} from '../db/schema.ts';
import {
  requireAuth,
  requireRole,
  hashPassword,
  verifyPassword,
  signSessionToken,
  ensureRoleId,
  generateOpaqueToken,
  logAudit,
  type AuthRequest,
  type SessionUser,
} from './auth.ts';
import {
  predictEnergyConsumption,
  optimizeRouteWithOsrm,
  runVehicleAllocationOptimizer,
  generateChargingSchedule,
  haversineKm,
} from './ai-engine.ts';
import {
  broadcastToUser,
  broadcastToFleet,
  broadcastToAdmins,
  broadcastToAll,
} from './ws.ts';
import { seedDemoData } from '../db/seed.ts';

export const apiRouter = Router();

// Helper: sanitize unexpected DB/service errors
function handleServerError(res: Response, err: unknown, fallback = 'Server error occurred.'): void {
  console.error('[API Error]', err);
  res.status(500).json({ error: fallback });
}

// Helper: CSV formula injection protection
function csvCell(val: unknown): string {
  const s = val == null ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

// Helper: create DB notification + broadcast live via WebSocket
async function createAndPushNotification(params: {
  userId: number;
  title: string;
  message: string;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  relatedOrderId?: number | null;
}): Promise<void> {
  try {
    const [inserted] = await db
      .insert(notifications)
      .values({
        userId: params.userId,
        title: params.title,
        message: params.message,
        category: params.category,
        severity: params.severity,
        relatedOrderId: params.relatedOrderId ?? null,
      })
      .returning();
    broadcastToUser(params.userId, 'notification:new', inserted);
  } catch (err) {
    console.error('Failed to push notification:', err);
  }
}

async function notifyFleetManagersAndAdmins(params: {
  fleetId: number | null;
  title: string;
  message: string;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  relatedOrderId?: number | null;
}): Promise<void> {
  const roleRows = await db.select().from(roles);
  const adminRoleId = roleRows.find((r) => r.name === 'ADMIN')?.id;
  const mgrRoleId = roleRows.find((r) => r.name === 'FLEET_MANAGER')?.id;

  const recipients = await db.select().from(users);
  for (const u of recipients) {
    if (!u.isActive) continue;
    if (
      u.roleId === adminRoleId ||
      (params.fleetId != null && u.roleId === mgrRoleId && u.fleetId === params.fleetId)
    ) {
      await createAndPushNotification({ ...params, userId: u.id });
    }
  }
}

// Allowed delivery state transitions
const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['ASSIGNED', 'DELAYED'],
  ASSIGNED: ['ACCEPTED', 'IN_PROGRESS', 'DELAYED', 'ISSUE_REPORTED'],
  ACCEPTED: ['IN_PROGRESS', 'DELAYED', 'ISSUE_REPORTED'],
  IN_PROGRESS: ['COMPLETED', 'DELAYED', 'ISSUE_REPORTED'],
  DELAYED: ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'ISSUE_REPORTED'],
  ISSUE_REPORTED: ['ASSIGNED', 'IN_PROGRESS', 'DELAYED', 'COMPLETED'],
  COMPLETED: [],
};

// ---------------- PUBLIC HEALTH ----------------
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'VoltSync', timestamp: new Date().toISOString() });
});

// ---------------- AUTHENTICATION ----------------
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

apiRouter.post('/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email and password.' });
    return;
  }
  try {
    // Ensure demo records exist on first sign-in attempt if database is empty
    await seedDemoData({ reset: false });

    const email = parsed.data.email.toLowerCase().trim();
    const rows = await db
      .select({
        user: users,
        roleName: roles.name,
        teamMemberId: deliveryTeamMembers.id,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .leftJoin(deliveryTeamMembers, eq(deliveryTeamMembers.userId, users.id))
      .where(eq(users.email, email))
      .limit(1);

    const record = rows[0];
    if (!record || !record.user.isActive || !verifyPassword(parsed.data.password, record.user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, record.user.id));

    const role = record.roleName as SessionUser['role'];
    const token = signSessionToken({
      id: record.user.id,
      uid: record.user.uid,
      email: record.user.email,
      role,
    });

    const sessionUser: SessionUser = {
      id: record.user.id,
      uid: record.user.uid,
      email: record.user.email,
      fullName: record.user.fullName,
      role,
      fleetId: record.user.fleetId,
      teamMemberId: record.teamMemberId ?? null,
      emailVerified: record.user.emailVerified,
      isActive: record.user.isActive,
    };

    await logAudit({
      actor: sessionUser,
      action: 'LOGIN',
      entityType: 'USER',
      entityId: sessionUser.id,
      metadata: { method: 'password' },
    });

    res.json({ token, user: sessionUser });
  } catch (err) {
    handleServerError(res, err, 'Login failed. Please try again.');
  }
});

// Public registration NEVER permits ADMIN role selection (strictly DELIVERY_MEMBER)
const registerSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  phone: z.string().max(30).optional(),
  licenseNumber: z.string().max(40).optional(),
});

apiRouter.post('/auth/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required fields (password min 8 chars).' });
    return;
  }
  try {
    await seedDemoData({ reset: false });
    const email = parsed.data.email.toLowerCase().trim();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing[0]) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const roleId = await ensureRoleId('DELIVERY_MEMBER');
    const fleetRows = await db.select().from(fleets).limit(1);
    const defaultFleetId = fleetRows[0]?.id ?? null;
    const verificationToken = generateOpaqueToken();
    const uid = `local-${generateOpaqueToken().slice(0, 16)}`;

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email,
        fullName: parsed.data.fullName.trim(),
        passwordHash: hashPassword(parsed.data.password),
        roleId,
        fleetId: defaultFleetId,
        phone: parsed.data.phone ?? null,
        emailVerified: false,
        verificationToken,
        isActive: true,
      })
      .returning();

    let teamMemberId: number | null = null;
    if (defaultFleetId != null) {
      const [member] = await db
        .insert(deliveryTeamMembers)
        .values({
          userId: created.id,
          fleetId: defaultFleetId,
          employeeCode: `DRV-${created.id + 200}`,
          licenseNumber: parsed.data.licenseNumber || `SG-DL-${5000 + created.id}`,
          availabilityStatus: 'AVAILABLE',
        })
        .returning();
      teamMemberId = member.id;
    }

    const sessionUser: SessionUser = {
      id: created.id,
      uid: created.uid,
      email: created.email,
      fullName: created.fullName,
      role: 'DELIVERY_MEMBER',
      fleetId: defaultFleetId,
      teamMemberId,
      emailVerified: false,
      isActive: true,
    };

    const token = signSessionToken({
      id: created.id,
      uid: created.uid,
      email: created.email,
      role: 'DELIVERY_MEMBER',
    });

    await logAudit({
      actor: sessionUser,
      action: 'REGISTER',
      entityType: 'USER',
      entityId: created.id,
      metadata: { role: 'DELIVERY_MEMBER' },
    });

    res.status(201).json({
      token,
      user: sessionUser,
      verificationNotice: 'Account created. Demo verification token generated.',
      demoVerificationToken: verificationToken,
    });
  } catch (err) {
    handleServerError(res, err, 'Registration failed.');
  }
});

apiRouter.post('/auth/verify-email', async (req, res) => {
  const token = z.string().min(10).safeParse(req.body?.token);
  if (!token.success) {
    res.status(400).json({ error: 'Invalid verification token.' });
    return;
  }
  try {
    const matched = await db
      .select()
      .from(users)
      .where(eq(users.verificationToken, token.data))
      .limit(1);
    if (!matched[0]) {
      res.status(400).json({ error: 'Verification link is invalid or already used.' });
      return;
    }
    await db
      .update(users)
      .set({ emailVerified: true, verificationToken: null, updatedAt: new Date() })
      .where(eq(users.id, matched[0].id));
    res.json({ verified: true, email: matched[0].email });
  } catch (err) {
    handleServerError(res, err, 'Email verification failed.');
  }
});

apiRouter.post('/auth/forgot-password', async (req, res) => {
  const emailParsed = z.string().email().safeParse(req.body?.email);
  if (!emailParsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  try {
    const email = emailParsed.data.toLowerCase().trim();
    const matched = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!matched[0]) {
      // Avoid leaking account existence
      res.json({ message: 'If an account matches that email, a reset token has been generated.' });
      return;
    }
    const resetToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await db
      .update(users)
      .set({ resetToken, resetTokenExpiresAt: expiresAt, updatedAt: new Date() })
      .where(eq(users.id, matched[0].id));

    res.json({
      message: 'Password reset token generated (Demo Mode — SMTP not configured).',
      demoResetToken: resetToken,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    handleServerError(res, err, 'Failed to process password reset request.');
  }
});

apiRouter.post('/auth/reset-password', async (req, res) => {
  const parsed = z
    .object({
      token: z.string().min(10),
      newPassword: z.string().min(8).max(100),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid token and new password (min 8 characters) required.' });
    return;
  }
  try {
    const matched = await db
      .select()
      .from(users)
      .where(eq(users.resetToken, parsed.data.token))
      .limit(1);
    const u = matched[0];
    if (!u || !u.resetTokenExpiresAt || u.resetTokenExpiresAt.getTime() < Date.now()) {
      res.status(400).json({ error: 'Reset token is invalid or expired.' });
      return;
    }
    await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.newPassword),
        resetToken: null,
        resetTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, u.id));
    await logAudit({
      action: 'PASSWORD_RESET',
      entityType: 'USER',
      entityId: u.id,
      metadata: { email: u.email },
    });
    res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (err) {
    handleServerError(res, err, 'Password reset failed.');
  }
});

apiRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  await logAudit({
    actor: req.authUser,
    action: 'LOGOUT',
    entityType: 'USER',
    entityId: req.authUser?.id,
  });
  res.json({ success: true });
});

apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    let fleet = null;
    if (u.fleetId != null) {
      const fRows = await db.select().from(fleets).where(eq(fleets.id, u.fleetId)).limit(1);
      fleet = fRows[0] ?? null;
    }
    res.json({ user: u, fleet });
  } catch (err) {
    handleServerError(res, err, 'Failed to load profile.');
  }
});

// ---------------- FLEETS ----------------
apiRouter.get('/fleets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const rows =
      u.role === 'ADMIN'
        ? await db.select().from(fleets)
        : u.fleetId != null
          ? await db.select().from(fleets).where(eq(fleets.id, u.fleetId))
          : [];
    res.json({ fleets: rows });
  } catch (err) {
    handleServerError(res, err, 'Failed to load fleets.');
  }
});

apiRouter.post('/fleets', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      code: z.string().min(2).max(20),
      name: z.string().min(2).max(100),
      region: z.string().min(2).max(100),
      depotAddress: z.string().min(4),
      depotLat: z.number().min(-90).max(90),
      depotLng: z.number().min(-180).max(180),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid fleet details.' });
    return;
  }
  try {
    const [created] = await db.insert(fleets).values(parsed.data).returning();
    await logAudit({
      actor: req.authUser,
      action: 'CREATE_FLEET',
      entityType: 'FLEET',
      entityId: created.id,
      metadata: { code: created.code },
    });
    res.status(201).json({ fleet: created });
  } catch (err) {
    handleServerError(res, err, 'Failed to create fleet.');
  }
});

// ---------------- USERS & TEAM ----------------
apiRouter.get('/users', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        role: roles.name,
        fleetId: users.fleetId,
        fleetName: fleets.name,
        phone: users.phone,
        isActive: users.isActive,
        emailVerified: users.emailVerified,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .leftJoin(fleets, eq(users.fleetId, fleets.id))
      .orderBy(desc(users.createdAt));
    res.json({ users: rows });
  } catch (err) {
    handleServerError(res, err, 'Failed to load users.');
  }
});

const createUserSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  role: z.enum(['FLEET_MANAGER', 'DELIVERY_MEMBER']),
  fleetId: z.number().int().positive(),
  phone: z.string().max(30).optional(),
  licenseNumber: z.string().max(40).optional(),
});

apiRouter.post(
  '/users',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user information provided.' });
      return;
    }
    const actor = req.authUser!;
    // Fleet managers may only create delivery members inside their own assigned fleet
    if (actor.role === 'FLEET_MANAGER') {
      if (parsed.data.role !== 'DELIVERY_MEMBER' || parsed.data.fleetId !== actor.fleetId) {
        res.status(403).json({
          error: 'Fleet managers can only invite delivery members within their assigned fleet.',
        });
        return;
      }
    }
    try {
      const email = parsed.data.email.toLowerCase().trim();
      const dup = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (dup[0]) {
        res.status(409).json({ error: 'A user with this email already exists.' });
        return;
      }
      const roleId = await ensureRoleId(parsed.data.role);
      const [created] = await db
        .insert(users)
        .values({
          uid: `usr-${generateOpaqueToken().slice(0, 16)}`,
          email,
          fullName: parsed.data.fullName.trim(),
          passwordHash: hashPassword(parsed.data.password),
          roleId,
          fleetId: parsed.data.fleetId,
          phone: parsed.data.phone ?? null,
          emailVerified: true,
          isActive: true,
        })
        .returning({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          fleetId: users.fleetId,
          isActive: users.isActive,
        });

      if (parsed.data.role === 'DELIVERY_MEMBER') {
        await db.insert(deliveryTeamMembers).values({
          userId: created.id,
          fleetId: parsed.data.fleetId,
          employeeCode: `DRV-${created.id + 300}`,
          licenseNumber: parsed.data.licenseNumber || `SG-DL-${6000 + created.id}`,
          availabilityStatus: 'AVAILABLE',
        });
      }

      await logAudit({
        actor,
        action: 'CREATE_USER',
        entityType: 'USER',
        entityId: created.id,
        metadata: { role: parsed.data.role, fleetId: parsed.data.fleetId },
      });

      res.status(201).json({ user: { ...created, role: parsed.data.role } });
    } catch (err) {
      handleServerError(res, err, 'Failed to create user.');
    }
  },
);

apiRouter.patch('/users/:id/status', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const userId = Number(req.params.id);
  const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid user ID or status.' });
    return;
  }
  try {
    const [updated] = await db
      .update(users)
      .set({ isActive: parsed.data.isActive, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ id: users.id, isActive: users.isActive });
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    await logAudit({
      actor: req.authUser,
      action: parsed.data.isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
      entityType: 'USER',
      entityId: userId,
    });
    res.json({ user: updated });
  } catch (err) {
    handleServerError(res, err, 'Failed to update user status.');
  }
});

apiRouter.get(
  '/team',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const rows = await db
        .select({
          id: deliveryTeamMembers.id,
          userId: deliveryTeamMembers.userId,
          fullName: users.fullName,
          email: users.email,
          phone: users.phone,
          isActive: users.isActive,
          fleetId: deliveryTeamMembers.fleetId,
          fleetName: fleets.name,
          employeeCode: deliveryTeamMembers.employeeCode,
          licenseNumber: deliveryTeamMembers.licenseNumber,
          assignedVehicleId: deliveryTeamMembers.assignedVehicleId,
          vehicleCode: vehicles.vehicleCode,
          vehicleModel: vehicles.model,
          vehicleBatteryPct: vehicles.currentBatteryPct,
          availabilityStatus: deliveryTeamMembers.availabilityStatus,
          completedCount: deliveryTeamMembers.completedCount,
          rating: deliveryTeamMembers.rating,
        })
        .from(deliveryTeamMembers)
        .innerJoin(users, eq(deliveryTeamMembers.userId, users.id))
        .innerJoin(fleets, eq(deliveryTeamMembers.fleetId, fleets.id))
        .leftJoin(vehicles, eq(deliveryTeamMembers.assignedVehicleId, vehicles.id));

      const filtered =
        actor.role === 'ADMIN'
          ? rows
          : rows.filter((r) => r.fleetId === actor.fleetId);

      // Attach active order counts & issues
      const allOrders = await db.select().from(deliveryOrders);
      const enriched = filtered.map((m) => {
        const myOrders = allOrders.filter((o) => o.assignedMemberId === m.id);
        const activeOrder = myOrders.find((o) =>
          ['IN_PROGRESS', 'ACCEPTED', 'ASSIGNED'].includes(o.status),
        );
        return {
          ...m,
          pendingOrders: myOrders.filter((o) =>
            ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'DELAYED'].includes(o.status),
          ).length,
          completedOrders: myOrders.filter((o) => o.status === 'COMPLETED').length,
          reportedIssues: myOrders.filter((o) => o.status === 'ISSUE_REPORTED').length,
          currentOrderCode: activeOrder?.orderCode ?? null,
          currentOrderStatus: activeOrder?.status ?? null,
        };
      });

      res.json({ team: enriched });
    } catch (err) {
      handleServerError(res, err, 'Failed to load delivery team.');
    }
  },
);

// ---------------- VEHICLES ----------------
apiRouter.get('/vehicles', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = req.authUser!;
    const rows = await db
      .select({
        id: vehicles.id,
        vehicleCode: vehicles.vehicleCode,
        registrationNumber: vehicles.registrationNumber,
        model: vehicles.model,
        fleetId: vehicles.fleetId,
        fleetName: fleets.name,
        batteryCapacityKwh: vehicles.batteryCapacityKwh,
        currentBatteryPct: vehicles.currentBatteryPct,
        maxPayloadKg: vehicles.maxPayloadKg,
        energyEfficiencyKwhPerKm: vehicles.energyEfficiencyKwhPerKm,
        currentLocationName: vehicles.currentLocationName,
        currentLat: vehicles.currentLat,
        currentLng: vehicles.currentLng,
        status: vehicles.status,
        maintenanceCondition: vehicles.maintenanceCondition,
        odometerKm: vehicles.odometerKm,
        batteryHealthPct: vehicles.batteryHealthPct,
        dataSource: vehicles.dataSource,
        assignedMemberId: deliveryTeamMembers.id,
        assignedMemberName: users.fullName,
      })
      .from(vehicles)
      .innerJoin(fleets, eq(vehicles.fleetId, fleets.id))
      .leftJoin(deliveryTeamMembers, eq(deliveryTeamMembers.assignedVehicleId, vehicles.id))
      .leftJoin(users, eq(deliveryTeamMembers.userId, users.id));

    let scoped = rows;
    if (actor.role === 'FLEET_MANAGER') {
      scoped = rows.filter((v) => v.fleetId === actor.fleetId);
    } else if (actor.role === 'DELIVERY_MEMBER') {
      scoped = rows.filter((v) => v.assignedMemberId === actor.teamMemberId);
    }

    res.json({ vehicles: scoped });
  } catch (err) {
    handleServerError(res, err, 'Failed to load vehicles.');
  }
});

const vehicleSchema = z.object({
  vehicleCode: z.string().min(2).max(20),
  registrationNumber: z.string().min(3).max(24),
  model: z.string().min(2).max(80),
  fleetId: z.number().int().positive(),
  batteryCapacityKwh: z.number().min(10).max(500),
  currentBatteryPct: z.number().min(0).max(100),
  maxPayloadKg: z.number().min(50).max(20000),
  energyEfficiencyKwhPerKm: z.number().min(0.05).max(2.0),
  currentLocationName: z.string().min(2).max(120),
  currentLat: z.number().min(-90).max(90),
  currentLng: z.number().min(-180).max(180),
  status: z.enum(['AVAILABLE', 'DELIVERING', 'CHARGING', 'MAINTENANCE', 'OFFLINE']).default('AVAILABLE'),
  maintenanceCondition: z.enum(['GOOD', 'DUE_SOON', 'SERVICE_REQUIRED']).default('GOOD'),
});

apiRouter.post('/vehicles', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = vehicleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid EV specifications.' });
    return;
  }
  try {
    const [created] = await db
      .insert(vehicles)
      .values({ ...parsed.data, dataSource: 'ACTUAL' })
      .returning();
    await logAudit({
      actor: req.authUser,
      action: 'CREATE_VEHICLE',
      entityType: 'VEHICLE',
      entityId: created.id,
      metadata: { vehicleCode: created.vehicleCode },
    });
    broadcastToFleet(created.fleetId, 'vehicle:updated', created);
    res.status(201).json({ vehicle: created });
  } catch (err) {
    handleServerError(res, err, 'Failed to add vehicle. Code or registration may already exist.');
  }
});

apiRouter.put(
  '/vehicles/:id',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const vehicleId = Number(req.params.id);
    if (!Number.isInteger(vehicleId)) {
      res.status(400).json({ error: 'Invalid vehicle ID.' });
      return;
    }
    const parsed = vehicleSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid vehicle update data.' });
      return;
    }
    try {
      const existing = await db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).limit(1);
      if (!existing[0]) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (req.authUser!.role === 'FLEET_MANAGER' && existing[0].fleetId !== req.authUser!.fleetId) {
        res.status(403).json({ error: 'You cannot modify vehicles outside your assigned fleet.' });
        return;
      }
      const [updated] = await db
        .update(vehicles)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(vehicles.id, vehicleId))
        .returning();

      if (updated.currentBatteryPct < 25) {
        await notifyFleetManagersAndAdmins({
          fleetId: updated.fleetId,
          title: `Low Battery Alert: ${updated.vehicleCode}`,
          message: `${updated.vehicleCode} (${updated.model}) battery dropped to ${updated.currentBatteryPct}%. Schedule charging immediately.`,
          category: 'LOW_BATTERY',
          severity: 'CRITICAL',
        });
      }

      await logAudit({
        actor: req.authUser,
        action: 'UPDATE_VEHICLE',
        entityType: 'VEHICLE',
        entityId: vehicleId,
        metadata: parsed.data,
      });
      broadcastToFleet(updated.fleetId, 'vehicle:updated', updated);
      res.json({ vehicle: updated });
    } catch (err) {
      handleServerError(res, err, 'Failed to update vehicle.');
    }
  },
);

apiRouter.delete('/vehicles/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const vehicleId = Number(req.params.id);
  if (!Number.isInteger(vehicleId)) {
    res.status(400).json({ error: 'Invalid vehicle ID.' });
    return;
  }
  try {
    const [deleted] = await db.delete(vehicles).where(eq(vehicles.id, vehicleId)).returning();
    if (!deleted) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }
    await logAudit({
      actor: req.authUser,
      action: 'DELETE_VEHICLE',
      entityType: 'VEHICLE',
      entityId: vehicleId,
      metadata: { vehicleCode: deleted.vehicleCode },
    });
    broadcastToAll('vehicle:updated', { deletedId: vehicleId });
    res.json({ deleted: true, id: vehicleId });
  } catch (err) {
    handleServerError(res, err, 'Failed to delete vehicle.');
  }
});

// ---------------- DELIVERIES ----------------
apiRouter.get('/deliveries', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = req.authUser!;
    const rows = await db
      .select({
        id: deliveryOrders.id,
        orderCode: deliveryOrders.orderCode,
        fleetId: deliveryOrders.fleetId,
        fleetName: fleets.name,
        customerName: deliveryOrders.customerName,
        customerPhone: deliveryOrders.customerPhone,
        packageDetails: deliveryOrders.packageDetails,
        packageWeightKg: deliveryOrders.packageWeightKg,
        pickupAddress: deliveryOrders.pickupAddress,
        pickupLat: deliveryOrders.pickupLat,
        pickupLng: deliveryOrders.pickupLng,
        deliveryAddress: deliveryOrders.deliveryAddress,
        deliveryLat: deliveryOrders.deliveryLat,
        deliveryLng: deliveryOrders.deliveryLng,
        priority: deliveryOrders.priority,
        deadline: deliveryOrders.deadline,
        status: deliveryOrders.status,
        assignedVehicleId: deliveryOrders.assignedVehicleId,
        vehicleCode: vehicles.vehicleCode,
        vehicleModel: vehicles.model,
        vehicleBatteryPct: vehicles.currentBatteryPct,
        assignedMemberId: deliveryOrders.assignedMemberId,
        assignedMemberName: users.fullName,
        estimatedDistanceKm: deliveryOrders.estimatedDistanceKm,
        estimatedDurationMin: deliveryOrders.estimatedDurationMin,
        estimatedEnergyKwh: deliveryOrders.estimatedEnergyKwh,
        actualEnergyKwh: deliveryOrders.actualEnergyKwh,
        issueNotes: deliveryOrders.issueNotes,
        completedAt: deliveryOrders.completedAt,
        createdAt: deliveryOrders.createdAt,
      })
      .from(deliveryOrders)
      .innerJoin(fleets, eq(deliveryOrders.fleetId, fleets.id))
      .leftJoin(vehicles, eq(deliveryOrders.assignedVehicleId, vehicles.id))
      .leftJoin(deliveryTeamMembers, eq(deliveryOrders.assignedMemberId, deliveryTeamMembers.id))
      .leftJoin(users, eq(deliveryTeamMembers.userId, users.id))
      .orderBy(desc(deliveryOrders.createdAt));

    let scoped = rows;
    if (actor.role === 'FLEET_MANAGER') {
      scoped = rows.filter((o) => o.fleetId === actor.fleetId);
    } else if (actor.role === 'DELIVERY_MEMBER') {
      scoped = rows.filter((o) => o.assignedMemberId === actor.teamMemberId);
    }

    res.json({ deliveries: scoped });
  } catch (err) {
    handleServerError(res, err, 'Failed to load deliveries.');
  }
});

const createDeliverySchema = z.object({
  fleetId: z.number().int().positive().optional(),
  customerName: z.string().min(2).max(120),
  customerPhone: z.string().max(30).optional(),
  packageDetails: z.string().min(2).max(200),
  packageWeightKg: z.number().min(1).max(15000),
  pickupAddress: z.string().min(3).max(200),
  pickupLat: z.number().min(-90).max(90),
  pickupLng: z.number().min(-180).max(180),
  deliveryAddress: z.string().min(3).max(200),
  deliveryLat: z.number().min(-90).max(90),
  deliveryLng: z.number().min(-180).max(180),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  deadline: z.string(),
  assignedVehicleId: z.number().int().positive().nullable().optional(),
  assignedMemberId: z.number().int().positive().nullable().optional(),
});

apiRouter.post(
  '/deliveries',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const parsed = createDeliverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all required delivery fields.' });
      return;
    }
    const actor = req.authUser!;
    const targetFleetId =
      actor.role === 'FLEET_MANAGER' ? actor.fleetId : (parsed.data.fleetId ?? null);
    if (targetFleetId == null) {
      res.status(400).json({ error: 'Fleet selection is required.' });
      return;
    }
    try {
      const distKm = Number(
        (haversineKm(parsed.data.pickupLat, parsed.data.pickupLng, parsed.data.deliveryLat, parsed.data.deliveryLng) * 1.26).toFixed(1),
      );
      const durMin = Math.max(8, Math.round((distKm / 34) * 60));
      const estPred = predictEnergyConsumption({
        batteryCapacityKwh: 85,
        currentBatteryPct: 80,
        efficiencyKwhPerKm: 0.24,
        vehicleModel: 'Standard EV Van',
        distanceKm: distKm,
        durationMin: durMin,
        payloadKg: parsed.data.packageWeightKg,
        maxPayloadKg: 1200,
        trafficCondition: 'MODERATE',
        roadCondition: 'URBAN_STOP_GO',
      });

      const orderCode = `ORD-${Math.floor(2500 + Math.random() * 7000)}`;
      const hasAssignment = Boolean(parsed.data.assignedVehicleId && parsed.data.assignedMemberId);
      const [created] = await db
        .insert(deliveryOrders)
        .values({
          orderCode,
          fleetId: targetFleetId,
          customerName: parsed.data.customerName,
          customerPhone: parsed.data.customerPhone ?? null,
          packageDetails: parsed.data.packageDetails,
          packageWeightKg: parsed.data.packageWeightKg,
          pickupAddress: parsed.data.pickupAddress,
          pickupLat: parsed.data.pickupLat,
          pickupLng: parsed.data.pickupLng,
          deliveryAddress: parsed.data.deliveryAddress,
          deliveryLat: parsed.data.deliveryLat,
          deliveryLng: parsed.data.deliveryLng,
          priority: parsed.data.priority,
          deadline: new Date(parsed.data.deadline),
          status: hasAssignment ? 'ASSIGNED' : 'PENDING',
          assignedVehicleId: parsed.data.assignedVehicleId ?? null,
          assignedMemberId: parsed.data.assignedMemberId ?? null,
          estimatedDistanceKm: distKm,
          estimatedDurationMin: durMin,
          estimatedEnergyKwh: estPred.predictedEnergyKwh,
          createdByUserId: actor.id,
        })
        .returning();

      await db.insert(deliveryStatusHistory).values({
        orderId: created.id,
        previousStatus: null,
        newStatus: created.status,
        changedByUserId: actor.id,
        notes: 'Order created.',
      });

      if (created.assignedMemberId) {
        const mRow = await db
          .select()
          .from(deliveryTeamMembers)
          .where(eq(deliveryTeamMembers.id, created.assignedMemberId))
          .limit(1);
        if (mRow[0]) {
          await createAndPushNotification({
            userId: mRow[0].userId,
            title: `New Delivery Assigned: ${created.orderCode}`,
            message: `${created.customerName} — ${created.deliveryAddress} (${created.packageWeightKg} kg).`,
            category: 'ASSIGNMENT',
            severity: created.priority === 'URGENT' ? 'WARNING' : 'INFO',
            relatedOrderId: created.id,
          });
        }
      }

      await logAudit({
        actor,
        action: 'CREATE_DELIVERY',
        entityType: 'DELIVERY_ORDER',
        entityId: created.id,
        metadata: { orderCode: created.orderCode, priority: created.priority },
      });
      broadcastToFleet(created.fleetId, 'delivery:updated', created);
      res.status(201).json({ delivery: created });
    } catch (err) {
      handleServerError(res, err, 'Failed to create delivery order.');
    }
  },
);

apiRouter.put(
  '/deliveries/:id',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId)) {
      res.status(400).json({ error: 'Invalid delivery ID.' });
      return;
    }
    const parsed = z
      .object({
        assignedVehicleId: z.number().int().positive().nullable().optional(),
        assignedMemberId: z.number().int().positive().nullable().optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        deadline: z.string().optional(),
        status: z
          .enum(['PENDING', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'DELAYED', 'ISSUE_REPORTED'])
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid delivery update payload.' });
      return;
    }
    try {
      const existing = await db.select().from(deliveryOrders).where(eq(deliveryOrders.id, orderId)).limit(1);
      const order = existing[0];
      if (!order) {
        res.status(404).json({ error: 'Delivery order not found.' });
        return;
      }
      if (req.authUser!.role === 'FLEET_MANAGER' && order.fleetId !== req.authUser!.fleetId) {
        res.status(403).json({ error: 'Access denied to orders outside your fleet.' });
        return;
      }

      const nextStatus =
        parsed.data.status ??
        (order.status === 'PENDING' && parsed.data.assignedVehicleId ? 'ASSIGNED' : order.status);

      const [updated] = await db
        .update(deliveryOrders)
        .set({
          assignedVehicleId:
            parsed.data.assignedVehicleId !== undefined
              ? parsed.data.assignedVehicleId
              : order.assignedVehicleId,
          assignedMemberId:
            parsed.data.assignedMemberId !== undefined
              ? parsed.data.assignedMemberId
              : order.assignedMemberId,
          priority: parsed.data.priority ?? order.priority,
          deadline: parsed.data.deadline ? new Date(parsed.data.deadline) : order.deadline,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(deliveryOrders.id, orderId))
        .returning();

      if (updated.assignedMemberId && updated.assignedMemberId !== order.assignedMemberId) {
        const mRow = await db
          .select()
          .from(deliveryTeamMembers)
          .where(eq(deliveryTeamMembers.id, updated.assignedMemberId))
          .limit(1);
        if (mRow[0]) {
          await createAndPushNotification({
            userId: mRow[0].userId,
            title: `Delivery Assigned: ${updated.orderCode}`,
            message: `You have been assigned order ${updated.orderCode} to ${updated.deliveryAddress}.`,
            category: 'ASSIGNMENT',
            severity: updated.priority === 'URGENT' ? 'WARNING' : 'INFO',
            relatedOrderId: updated.id,
          });
        }
      }

      await logAudit({
        actor: req.authUser,
        action: 'UPDATE_DELIVERY',
        entityType: 'DELIVERY_ORDER',
        entityId: orderId,
        metadata: parsed.data,
      });
      broadcastToFleet(updated.fleetId, 'delivery:updated', updated);
      res.json({ delivery: updated });
    } catch (err) {
      handleServerError(res, err, 'Failed to update delivery.');
    }
  },
);

apiRouter.patch('/deliveries/:id/status', requireAuth, async (req: AuthRequest, res) => {
  const orderId = Number(req.params.id);
  const parsed = z
    .object({
      status: z.enum(['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'DELAYED', 'ISSUE_REPORTED']),
      notes: z.string().max(500).optional(),
      actualEnergyKwh: z.number().min(0).max(500).optional(),
    })
    .safeParse(req.body);
  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status update request.' });
    return;
  }
  try {
    const actor = req.authUser!;
    const existing = await db.select().from(deliveryOrders).where(eq(deliveryOrders.id, orderId)).limit(1);
    const order = existing[0];
    if (!order) {
      res.status(404).json({ error: 'Delivery order not found.' });
      return;
    }
    if (actor.role === 'FLEET_MANAGER' && order.fleetId !== actor.fleetId) {
      res.status(403).json({ error: 'Unauthorized fleet access.' });
      return;
    }
    if (actor.role === 'DELIVERY_MEMBER' && order.assignedMemberId !== actor.teamMemberId) {
      res.status(403).json({ error: 'You can only update your own assigned deliveries.' });
      return;
    }

    const allowed = ALLOWED_STATUS_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(parsed.data.status)) {
      res.status(400).json({
        error: `Cannot transition delivery from ${order.status} to ${parsed.data.status}.`,
      });
      return;
    }

    const isCompleted = parsed.data.status === 'COMPLETED';
    const [updated] = await db
      .update(deliveryOrders)
      .set({
        status: parsed.data.status,
        issueNotes:
          parsed.data.status === 'ISSUE_REPORTED' || parsed.data.status === 'DELAYED'
            ? (parsed.data.notes ?? order.issueNotes)
            : order.issueNotes,
        actualEnergyKwh:
          parsed.data.actualEnergyKwh ??
          (isCompleted ? (order.estimatedEnergyKwh ?? 2.4) : order.actualEnergyKwh),
        completedAt: isCompleted ? new Date() : order.completedAt,
        updatedAt: new Date(),
      })
      .where(eq(deliveryOrders.id, orderId))
      .returning();

    await db.insert(deliveryStatusHistory).values({
      orderId,
      previousStatus: order.status,
      newStatus: parsed.data.status,
      changedByUserId: actor.id,
      notes: parsed.data.notes ?? null,
    });

    // Update vehicle & driver status coherently
    if (updated.assignedVehicleId) {
      const vRow = await db
        .select()
        .from(vehicles)
        .where(eq(vehicles.id, updated.assignedVehicleId))
        .limit(1);
      if (vRow[0]) {
        if (parsed.data.status === 'IN_PROGRESS') {
          await db
            .update(vehicles)
            .set({ status: 'DELIVERING', updatedAt: new Date() })
            .where(eq(vehicles.id, vRow[0].id));
        } else if (isCompleted) {
          const consumedPct = ((updated.actualEnergyKwh ?? 2.2) / vRow[0].batteryCapacityKwh) * 100;
          const nextSoc = Number(Math.max(5, vRow[0].currentBatteryPct - consumedPct).toFixed(1));
          await db
            .update(vehicles)
            .set({
              status: 'AVAILABLE',
              currentBatteryPct: nextSoc,
              odometerKm: Number((vRow[0].odometerKm + (updated.estimatedDistanceKm ?? 6)).toFixed(1)),
              updatedAt: new Date(),
            })
            .where(eq(vehicles.id, vRow[0].id));
          if (nextSoc < 25) {
            await notifyFleetManagersAndAdmins({
              fleetId: updated.fleetId,
              title: `Low Battery After Delivery: ${vRow[0].vehicleCode}`,
              message: `${vRow[0].vehicleCode} finished ${updated.orderCode} at ${nextSoc}% SoC. Charging recommended.`,
              category: 'LOW_BATTERY',
              severity: 'CRITICAL',
              relatedOrderId: orderId,
            });
          }
        }
      }
    }

    if (updated.assignedMemberId && isCompleted) {
      const mRow = await db
        .select()
        .from(deliveryTeamMembers)
        .where(eq(deliveryTeamMembers.id, updated.assignedMemberId))
        .limit(1);
      if (mRow[0]) {
        await db
          .update(deliveryTeamMembers)
          .set({
            availabilityStatus: 'AVAILABLE',
            completedCount: mRow[0].completedCount + 1,
          })
          .where(eq(deliveryTeamMembers.id, mRow[0].id));
      }
    }

    if (parsed.data.status === 'ISSUE_REPORTED' || parsed.data.status === 'DELAYED') {
      await notifyFleetManagersAndAdmins({
        fleetId: updated.fleetId,
        title: `${parsed.data.status === 'ISSUE_REPORTED' ? 'Issue Reported' : 'Delivery Delayed'}: ${updated.orderCode}`,
        message: `${actor.fullName}: ${parsed.data.notes ?? 'Driver reported a disruption.'}`,
        category: 'DELAY',
        severity: parsed.data.status === 'ISSUE_REPORTED' ? 'CRITICAL' : 'WARNING',
        relatedOrderId: orderId,
      });
    }

    await logAudit({
      actor,
      action: 'DELIVERY_STATUS_CHANGE',
      entityType: 'DELIVERY_ORDER',
      entityId: orderId,
      metadata: { from: order.status, to: parsed.data.status, notes: parsed.data.notes },
    });

    broadcastToFleet(updated.fleetId, 'delivery:updated', updated);
    if (updated.assignedMemberId) {
      const mRow = await db
        .select()
        .from(deliveryTeamMembers)
        .where(eq(deliveryTeamMembers.id, updated.assignedMemberId))
        .limit(1);
      if (mRow[0]) {
        broadcastToUser(mRow[0].userId, 'delivery:updated', updated);
      }
    }

    res.json({ delivery: updated });
  } catch (err) {
    handleServerError(res, err, 'Failed to update delivery status.');
  }
});

// ---------------- MAINTENANCE REPORTS ----------------
apiRouter.get('/maintenance', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = req.authUser!;
    const rows = await db
      .select({
        id: vehicleMaintenance.id,
        vehicleId: vehicleMaintenance.vehicleId,
        vehicleCode: vehicles.vehicleCode,
        vehicleModel: vehicles.model,
        fleetId: vehicles.fleetId,
        reportedBy: users.fullName,
        issueType: vehicleMaintenance.issueType,
        description: vehicleMaintenance.description,
        severity: vehicleMaintenance.severity,
        status: vehicleMaintenance.status,
        createdAt: vehicleMaintenance.createdAt,
      })
      .from(vehicleMaintenance)
      .innerJoin(vehicles, eq(vehicleMaintenance.vehicleId, vehicles.id))
      .leftJoin(users, eq(vehicleMaintenance.reportedByUserId, users.id))
      .orderBy(desc(vehicleMaintenance.createdAt));

    const scoped =
      actor.role === 'ADMIN'
        ? rows
        : rows.filter((r) => r.fleetId === actor.fleetId);
    res.json({ maintenance: scoped });
  } catch (err) {
    handleServerError(res, err, 'Failed to load maintenance logs.');
  }
});

apiRouter.post('/maintenance', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      vehicleId: z.number().int().positive(),
      issueType: z.enum(['BATTERY', 'TIRES', 'BRAKES', 'TELEMATICS', 'BODY', 'SCHEDULED_SERVICE']),
      description: z.string().min(5).max(500),
      severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide issue details.' });
    return;
  }
  try {
    const vRows = await db.select().from(vehicles).where(eq(vehicles.id, parsed.data.vehicleId)).limit(1);
    const v = vRows[0];
    if (!v) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }
    const [created] = await db
      .insert(vehicleMaintenance)
      .values({
        vehicleId: v.id,
        reportedByUserId: req.authUser!.id,
        issueType: parsed.data.issueType,
        description: parsed.data.description,
        severity: parsed.data.severity,
        status: 'OPEN',
      })
      .returning();

    if (parsed.data.severity === 'CRITICAL') {
      await db
        .update(vehicles)
        .set({ maintenanceCondition: 'SERVICE_REQUIRED', status: 'MAINTENANCE', updatedAt: new Date() })
        .where(eq(vehicles.id, v.id));
    }

    await notifyFleetManagersAndAdmins({
      fleetId: v.fleetId,
      title: `Vehicle Problem Reported: ${v.vehicleCode}`,
      message: `${parsed.data.issueType} (${parsed.data.severity}): ${parsed.data.description}`,
      category: 'SYSTEM',
      severity: parsed.data.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
    });

    res.status(201).json({ maintenance: created });
  } catch (err) {
    handleServerError(res, err, 'Failed to report vehicle issue.');
  }
});

// ---------------- CHARGING STATIONS & SCHEDULES ----------------
apiRouter.get('/charging/stations', requireAuth, async (_req, res) => {
  try {
    const stations = await db.select().from(chargingStations);
    const slots = await db.select().from(chargingSlots);
    const activeSchedules = await db
      .select()
      .from(chargingSchedules)
      .where(inArray(chargingSchedules.status, ['SCHEDULED', 'IN_PROGRESS']));

    const enriched = stations.map((s) => {
      const stSlots = slots.filter((sl) => sl.stationId === s.id);
      const availableSlots = stSlots.filter((sl) => sl.status === 'AVAILABLE').length;
      const occupiedSlots = stSlots.filter((sl) => sl.status === 'OCCUPIED' || sl.status === 'RESERVED').length;
      const utilizationPct =
        stSlots.length > 0 ? Math.round((occupiedSlots / stSlots.length) * 100) : 0;
      return {
        ...s,
        slots: stSlots,
        availableSlots,
        occupiedSlots,
        utilizationPct,
        upcomingCount: activeSchedules.filter((sc) => sc.stationId === s.id).length,
      };
    });
    res.json({ stations: enriched });
  } catch (err) {
    handleServerError(res, err, 'Failed to load charging stations.');
  }
});

apiRouter.post('/charging/stations', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      stationCode: z.string().min(2).max(24),
      name: z.string().min(2).max(120),
      address: z.string().min(4).max(200),
      fleetId: z.number().int().positive().nullable().optional(),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      totalSlots: z.number().int().min(1).max(24),
      maxPowerKw: z.number().min(7).max(350),
      chargerType: z.enum(['DC_FAST', 'DC_STANDARD', 'AC_LEVEL2']).default('DC_FAST'),
      costPerKwh: z.number().min(0.05).max(2.0).default(0.32),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid charging station details.' });
    return;
  }
  try {
    const [station] = await db.insert(chargingStations).values(parsed.data).returning();
    for (let i = 1; i <= station.totalSlots; i++) {
      await db.insert(chargingSlots).values({
        stationId: station.id,
        slotNumber: `S${i}`,
        powerKw: station.maxPowerKw,
        connectorType: station.chargerType === 'AC_LEVEL2' ? 'TYPE2' : 'CCS2',
        status: 'AVAILABLE',
      });
    }
    await logAudit({
      actor: req.authUser,
      action: 'CREATE_CHARGING_STATION',
      entityType: 'CHARGING_STATION',
      entityId: station.id,
    });
    broadcastToAll('charging:updated', station);
    res.status(201).json({ station });
  } catch (err) {
    handleServerError(res, err, 'Failed to add charging station.');
  }
});

apiRouter.put(
  '/charging/stations/:id',
  requireAuth,
  requireRole('ADMIN'),
  async (req: AuthRequest, res) => {
    const stationId = Number(req.params.id);
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        maxPowerKw: z.number().min(7).max(350).optional(),
        costPerKwh: z.number().min(0.05).max(2.0).optional(),
        status: z.enum(['OPERATIONAL', 'DEGRADED', 'OFFLINE']).optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(stationId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid station update request.' });
      return;
    }
    try {
      const [updated] = await db
        .update(chargingStations)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(chargingStations.id, stationId))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Charging station not found.' });
        return;
      }
      if (parsed.data.status === 'OFFLINE') {
        await notifyFleetManagersAndAdmins({
          fleetId: updated.fleetId,
          title: `Charging Station Offline: ${updated.name}`,
          message: `${updated.name} is offline. Run Dynamic Re-Optimization to reroute scheduled vehicles.`,
          category: 'CHARGING',
          severity: 'CRITICAL',
        });
      }
      broadcastToAll('charging:updated', updated);
      res.json({ station: updated });
    } catch (err) {
      handleServerError(res, err, 'Failed to update charging station.');
    }
  },
);

apiRouter.get('/charging/schedules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = req.authUser!;
    const rows = await db
      .select({
        id: chargingSchedules.id,
        vehicleId: chargingSchedules.vehicleId,
        vehicleCode: vehicles.vehicleCode,
        vehicleModel: vehicles.model,
        fleetId: vehicles.fleetId,
        stationId: chargingSchedules.stationId,
        stationName: chargingStations.name,
        slotId: chargingSchedules.slotId,
        slotNumber: chargingSlots.slotNumber,
        powerKw: chargingSlots.powerKw,
        startBatteryPct: chargingSchedules.startBatteryPct,
        targetBatteryPct: chargingSchedules.targetBatteryPct,
        energyRequiredKwh: chargingSchedules.energyRequiredKwh,
        estimatedDurationMin: chargingSchedules.estimatedDurationMin,
        scheduledStart: chargingSchedules.scheduledStart,
        scheduledEnd: chargingSchedules.scheduledEnd,
        priority: chargingSchedules.priority,
        status: chargingSchedules.status,
        chargingEfficiency: chargingSchedules.chargingEfficiency,
        source: chargingSchedules.source,
        notes: chargingSchedules.notes,
      })
      .from(chargingSchedules)
      .innerJoin(vehicles, eq(chargingSchedules.vehicleId, vehicles.id))
      .innerJoin(chargingStations, eq(chargingSchedules.stationId, chargingStations.id))
      .leftJoin(chargingSlots, eq(chargingSchedules.slotId, chargingSlots.id))
      .orderBy(desc(chargingSchedules.scheduledStart));

    let scoped = rows;
    if (actor.role === 'FLEET_MANAGER') {
      scoped = rows.filter((r) => r.fleetId === actor.fleetId);
    } else if (actor.role === 'DELIVERY_MEMBER') {
      const mRows = await db
        .select()
        .from(deliveryTeamMembers)
        .where(eq(deliveryTeamMembers.userId, actor.id))
        .limit(1);
      const myVehicleId = mRows[0]?.assignedVehicleId;
      scoped = rows.filter((r) => r.vehicleId === myVehicleId);
    }

    res.json({ schedules: scoped });
  } catch (err) {
    handleServerError(res, err, 'Failed to load charging schedules.');
  }
});

apiRouter.post(
  '/charging/schedules',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        vehicleId: z.number().int().positive(),
        stationId: z.number().int().positive(),
        targetBatteryPct: z.number().min(20).max(100).default(85),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid schedule request.' });
      return;
    }
    try {
      const vRows = await db.select().from(vehicles).where(eq(vehicles.id, parsed.data.vehicleId)).limit(1);
      const stRows = await db.select().from(chargingStations).where(eq(chargingStations.id, parsed.data.stationId)).limit(1);
      const slotRows = await db.select().from(chargingSlots).where(eq(chargingSlots.stationId, parsed.data.stationId));
      const v = vRows[0];
      const st = stRows[0];
      if (!v || !st) {
        res.status(404).json({ error: 'Vehicle or charging station not found.' });
        return;
      }
      if (st.status !== 'OPERATIONAL') {
        res.status(400).json({ error: 'Selected charging station is currently offline.' });
        return;
      }
      const plans = generateChargingSchedule({
        vehicles: [{
          id: v.id,
          vehicleCode: v.vehicleCode,
          model: v.model,
          batteryCapacityKwh: v.batteryCapacityKwh,
          currentBatteryPct: v.currentBatteryPct,
          currentLat: v.currentLat,
          currentLng: v.currentLng,
          status: v.status,
          hasUrgentOrder: false,
        }],
        stations: [{
          id: st.id,
          name: st.name,
          lat: st.lat,
          lng: st.lng,
          maxPowerKw: st.maxPowerKw,
          status: st.status,
          slots: slotRows,
        }],
        targetSocThresholdPct: 100,
      });
      const plan = plans[0];
      if (!plan) {
        res.status(400).json({ error: 'No available charging slot found at this station.' });
        return;
      }
      const [created] = await db
        .insert(chargingSchedules)
        .values({
          vehicleId: plan.vehicleId,
          stationId: plan.stationId,
          slotId: plan.slotId,
          startBatteryPct: plan.startBatteryPct,
          targetBatteryPct: parsed.data.targetBatteryPct,
          energyRequiredKwh: plan.energyRequiredKwh,
          estimatedDurationMin: plan.estimatedDurationMin,
          scheduledStart: plan.scheduledStart,
          scheduledEnd: plan.scheduledEnd,
          priority: plan.priority,
          status: 'SCHEDULED',
          chargingEfficiency: plan.chargingEfficiency,
          source: 'MANUAL',
          notes: plan.notes,
        })
        .returning();
      broadcastToAll('charging:updated', created);
      res.status(201).json({ schedule: created });
    } catch (err) {
      handleServerError(res, err, 'Failed to create charging schedule.');
    }
  },
);

// ---------------- AI INTELLIGENCE ENDPOINTS ----------------
const predictEnergySchema = z.object({
  vehicleId: z.number().int().positive().optional(),
  batteryCapacityKwh: z.number().min(10).max(500).optional(),
  currentBatteryPct: z.number().min(0).max(100).optional(),
  efficiencyKwhPerKm: z.number().min(0.05).max(2.0).optional(),
  vehicleModel: z.string().optional(),
  maxPayloadKg: z.number().min(50).max(20000).optional(),
  distanceKm: z.number().min(0.5).max(600),
  durationMin: z.number().min(2).max(1200),
  payloadKg: z.number().min(0).max(15000),
  trafficCondition: z.enum(['LOW', 'MODERATE', 'HIGH', 'SEVERE']).default('MODERATE'),
  roadCondition: z.enum(['DRY', 'WET', 'URBAN_STOP_GO', 'HIGHWAY']).default('URBAN_STOP_GO'),
  elevationGainM: z.number().min(-500).max(2000).default(12),
  ambientTempC: z.number().min(-20).max(55).default(29),
});

apiRouter.post('/ai/predict-energy', requireAuth, async (req: AuthRequest, res) => {
  const parsed = predictEnergySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid route and vehicle parameters.' });
    return;
  }
  try {
    let batteryCapacityKwh = parsed.data.batteryCapacityKwh ?? 85;
    let currentBatteryPct = parsed.data.currentBatteryPct ?? 75;
    let efficiencyKwhPerKm = parsed.data.efficiencyKwhPerKm ?? 0.24;
    let vehicleModel = parsed.data.vehicleModel ?? 'Commercial EV Van';
    let maxPayloadKg = parsed.data.maxPayloadKg ?? 1200;

    if (parsed.data.vehicleId) {
      const vRows = await db.select().from(vehicles).where(eq(vehicles.id, parsed.data.vehicleId)).limit(1);
      if (vRows[0]) {
        batteryCapacityKwh = vRows[0].batteryCapacityKwh;
        currentBatteryPct = vRows[0].currentBatteryPct;
        efficiencyKwhPerKm = vRows[0].energyEfficiencyKwhPerKm;
        vehicleModel = vRows[0].model;
        maxPayloadKg = vRows[0].maxPayloadKg;
      }
    }

    const prediction = predictEnergyConsumption({
      batteryCapacityKwh,
      currentBatteryPct,
      efficiencyKwhPerKm,
      vehicleModel,
      distanceKm: parsed.data.distanceKm,
      durationMin: parsed.data.durationMin,
      payloadKg: parsed.data.payloadKg,
      maxPayloadKg,
      trafficCondition: parsed.data.trafficCondition,
      roadCondition: parsed.data.roadCondition,
      elevationGainM: parsed.data.elevationGainM,
      ambientTempC: parsed.data.ambientTempC,
    });

    await db.insert(energyPredictions).values({
      vehicleId: parsed.data.vehicleId ?? null,
      modelName: prediction.modelName,
      isSimulatedTraining: true,
      inputsJson: parsed.data,
      predictedEnergyKwh: prediction.predictedEnergyKwh,
      batteryPctConsumed: prediction.batteryPctConsumed,
      expectedRemainingPct: prediction.expectedRemainingPct,
      estimatedRemainingRangeKm: prediction.estimatedRemainingRangeKm,
      maeKwh: prediction.metrics.maeKwh,
      rmseKwh: prediction.metrics.rmseKwh,
      r2Score: prediction.metrics.r2Score,
    });

    res.json({ prediction });
  } catch (err) {
    handleServerError(res, err, 'Energy prediction failed.');
  }
});

apiRouter.post(
  '/ai/allocate-vehicles',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const allOrders = await db.select().from(deliveryOrders);
      const pendingOrders = allOrders.filter(
        (o) =>
          (o.status === 'PENDING' || o.status === 'DELAYED') &&
          (actor.role === 'ADMIN' || o.fleetId === actor.fleetId),
      );
      const allVehicles = await db.select().from(vehicles);
      const scopedVehicles =
        actor.role === 'ADMIN'
          ? allVehicles
          : allVehicles.filter((v) => v.fleetId === actor.fleetId);

      const activeCounts = new Map<number, number>();
      for (const o of allOrders) {
        if (o.assignedVehicleId && ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'].includes(o.status)) {
          activeCounts.set(o.assignedVehicleId, (activeCounts.get(o.assignedVehicleId) ?? 0) + 1);
        }
      }

      const memberRows = await db
        .select({
          id: deliveryTeamMembers.id,
          userId: deliveryTeamMembers.userId,
          fullName: users.fullName,
          fleetId: deliveryTeamMembers.fleetId,
          assignedVehicleId: deliveryTeamMembers.assignedVehicleId,
          availabilityStatus: deliveryTeamMembers.availabilityStatus,
          completedCount: deliveryTeamMembers.completedCount,
        })
        .from(deliveryTeamMembers)
        .innerJoin(users, eq(deliveryTeamMembers.userId, users.id));

      const decisions = runVehicleAllocationOptimizer({
        orders: pendingOrders,
        vehicles: scopedVehicles.map((v) => ({
          ...v,
          activeOrderCount: activeCounts.get(v.id) ?? 0,
        })),
        members: memberRows.filter((m) => actor.role === 'ADMIN' || m.fleetId === actor.fleetId),
      });

      // Optionally apply recommendations if requested
      const autoSaveRecs = req.body?.saveRecommendations !== false;
      if (autoSaveRecs) {
        for (const d of decisions) {
          if (d.selectedVehicleId) {
            const ord = pendingOrders.find((o) => o.id === d.orderId);
            await db.insert(aiRecommendations).values({
              fleetId: ord?.fleetId ?? actor.fleetId,
              recommendationType: 'VEHICLE_ALLOCATION',
              triggerEvent: 'MANUAL_AI_ALLOCATION',
              orderId: d.orderId,
              recommendedVehicleId: d.selectedVehicleId,
              recommendedMemberId: d.selectedMemberId,
              summary: `Assign ${d.selectedVehicleCode} (${d.selectedVehicleModel}) to ${d.orderCode}`,
              rationale: d.reason,
              detailsJson: d,
              status: 'PENDING_APPROVAL',
            });
          }
        }
      }

      await logAudit({
        actor,
        action: 'AI_ALLOCATE_VEHICLES',
        entityType: 'AI_OPTIMIZER',
        metadata: { evaluatedOrders: pendingOrders.length, recommendations: decisions.length },
      });

      res.json({
        evaluatedOrders: pendingOrders.length,
        decisions,
        solver: 'Constraint-Based Multi-Objective EV Fleet Optimizer (Hard Reserve & Payload Enforcement)',
      });
    } catch (err) {
      handleServerError(res, err, 'AI vehicle allocation failed.');
    }
  },
);

apiRouter.post('/ai/optimize-route', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      orderId: z.number().int().positive().optional(),
      originLat: z.number().min(-90).max(90).optional(),
      originLng: z.number().min(-180).max(180).optional(),
      destLat: z.number().min(-90).max(90).optional(),
      destLng: z.number().min(-180).max(180).optional(),
      vehicleId: z.number().int().positive().optional(),
      trafficCondition: z.enum(['LOW', 'MODERATE', 'HIGH', 'SEVERE']).default('MODERATE'),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid route optimization input.' });
    return;
  }
  try {
    let originLat = parsed.data.originLat;
    let originLng = parsed.data.originLng;
    let destLat = parsed.data.destLat;
    let destLng = parsed.data.destLng;
    let payloadKg = 300;
    let priority = parsed.data.priority;
    let vehicleId = parsed.data.vehicleId;

    if (parsed.data.orderId) {
      const oRows = await db.select().from(deliveryOrders).where(eq(deliveryOrders.id, parsed.data.orderId)).limit(1);
      if (oRows[0]) {
        originLat = oRows[0].pickupLat;
        originLng = oRows[0].pickupLng;
        destLat = oRows[0].deliveryLat;
        destLng = oRows[0].deliveryLng;
        payloadKg = oRows[0].packageWeightKg;
        priority = oRows[0].priority as typeof priority;
        vehicleId = vehicleId ?? oRows[0].assignedVehicleId ?? undefined;
      }
    }

    if (originLat == null || originLng == null || destLat == null || destLng == null) {
      res.status(400).json({ error: 'Origin and destination coordinates or orderId are required.' });
      return;
    }

    let v = null;
    if (vehicleId) {
      const vRows = await db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).limit(1);
      v = vRows[0] ?? null;
    }

    const result = await optimizeRouteWithOsrm({
      originLat,
      originLng,
      destLat,
      destLng,
      vehicleModel: v?.model ?? 'Commercial EV Van',
      batteryCapacityKwh: v?.batteryCapacityKwh ?? 85,
      currentBatteryPct: v?.currentBatteryPct ?? 75,
      efficiencyKwhPerKm: v?.energyEfficiencyKwhPerKm ?? 0.24,
      payloadKg,
      maxPayloadKg: v?.maxPayloadKg ?? 1200,
      trafficCondition: parsed.data.trafficCondition,
      priority,
    });

    await db.insert(routePredictions).values({
      orderId: parsed.data.orderId ?? null,
      vehicleId: v?.id ?? null,
      originLat,
      originLng,
      destinationLat: destLat,
      destinationLng: destLng,
      recommendedDistanceKm: result.recommended.distanceKm,
      recommendedDurationMin: result.recommended.durationMin,
      recommendedEnergyKwh: result.recommended.energyKwh,
      alternativeDistanceKm: result.alternative?.distanceKm ?? null,
      alternativeDurationMin: result.alternative?.durationMin ?? null,
      alternativeEnergyKwh: result.alternative?.energyKwh ?? null,
      energySavedKwh: result.energySavedKwh,
      routingSource: result.routingSource,
      geometryJson: result.recommended.coordinates,
      alternativeGeometryJson: result.alternative?.coordinates ?? null,
    });

    res.json({ route: result });
  } catch (err) {
    handleServerError(res, err, 'Route optimization failed.');
  }
});

apiRouter.post(
  '/ai/optimize-charging',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const thresholdPct = Number(req.body?.thresholdPct ?? 55);
      const applyToDb = req.body?.apply === true;

      const allVehicles = await db.select().from(vehicles);
      const scopedVehicles =
        actor.role === 'ADMIN'
          ? allVehicles
          : allVehicles.filter((v) => v.fleetId === actor.fleetId);

      const allOrders = await db.select().from(deliveryOrders);
      const urgentVehicleIds = new Set(
        allOrders
          .filter((o) => o.priority === 'URGENT' && o.assignedVehicleId && o.status !== 'COMPLETED')
          .map((o) => o.assignedVehicleId!),
      );

      const stations = await db.select().from(chargingStations);
      const slots = await db.select().from(chargingSlots);
      const activeSchedules = await db
        .select()
        .from(chargingSchedules)
        .where(inArray(chargingSchedules.status, ['SCHEDULED', 'IN_PROGRESS']));

      const slotBusyUntil = new Map<number, number>();
      for (const sc of activeSchedules) {
        if (sc.slotId) {
          const endMs = new Date(sc.scheduledEnd).getTime();
          slotBusyUntil.set(sc.slotId, Math.max(slotBusyUntil.get(sc.slotId) ?? 0, endMs));
        }
      }

      const plans = generateChargingSchedule({
        vehicles: scopedVehicles.map((v) => ({
          id: v.id,
          vehicleCode: v.vehicleCode,
          model: v.model,
          batteryCapacityKwh: v.batteryCapacityKwh,
          currentBatteryPct: v.currentBatteryPct,
          currentLat: v.currentLat,
          currentLng: v.currentLng,
          status: v.status,
          hasUrgentOrder: urgentVehicleIds.has(v.id),
        })),
        stations: stations.map((s) => ({
          ...s,
          slots: slots.filter((sl) => sl.stationId === s.id),
        })),
        existingSlotFreeAt: slotBusyUntil,
        targetSocThresholdPct: thresholdPct,
      });

      if (applyToDb && plans.length > 0) {
        for (const p of plans) {
          await db.insert(chargingSchedules).values({
            vehicleId: p.vehicleId,
            stationId: p.stationId,
            slotId: p.slotId,
            startBatteryPct: p.startBatteryPct,
            targetBatteryPct: p.targetBatteryPct,
            energyRequiredKwh: p.energyRequiredKwh,
            estimatedDurationMin: p.estimatedDurationMin,
            scheduledStart: p.scheduledStart,
            scheduledEnd: p.scheduledEnd,
            priority: p.priority,
            status: 'SCHEDULED',
            chargingEfficiency: p.chargingEfficiency,
            source: 'AI_OPTIMIZER',
            notes: p.notes,
          });
        }
        broadcastToAll('charging:updated', { count: plans.length });
      }

      await logAudit({
        actor,
        action: 'AI_OPTIMIZE_CHARGING',
        entityType: 'CHARGING_SCHEDULE',
        metadata: { scheduledCount: plans.length, applied: applyToDb },
      });

      res.json({
        plans,
        assumptions: 'CC-CV charge curve with 88% AC-DC conversion efficiency and tapered charging rate above 80% SoC.',
      });
    } catch (err) {
      handleServerError(res, err, 'Charging optimization failed.');
    }
  },
);

apiRouter.post(
  '/ai/reoptimize-fleet',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        triggerEvent: z
          .enum([
            'VEHICLE_UNAVAILABLE',
            'LOW_BATTERY_DROP',
            'DELIVERY_DELAY',
            'URGENT_ORDER',
            'STATION_OFFLINE',
            'BETTER_ROUTE',
          ])
          .default('LOW_BATTERY_DROP'),
        details: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid re-optimization trigger.' });
      return;
    }
    try {
      const actor = req.authUser!;
      const allOrders = await db.select().from(deliveryOrders);
      const allVehicles = await db.select().from(vehicles);
      const scopedVehicles =
        actor.role === 'ADMIN'
          ? allVehicles
          : allVehicles.filter((v) => v.fleetId === actor.fleetId);
      const memberRows = await db
        .select({
          id: deliveryTeamMembers.id,
          userId: deliveryTeamMembers.userId,
          fullName: users.fullName,
          fleetId: deliveryTeamMembers.fleetId,
          assignedVehicleId: deliveryTeamMembers.assignedVehicleId,
          availabilityStatus: deliveryTeamMembers.availabilityStatus,
          completedCount: deliveryTeamMembers.completedCount,
        })
        .from(deliveryTeamMembers)
        .innerJoin(users, eq(deliveryTeamMembers.userId, users.id));

      // Identify at-risk orders (pending, delayed, issue reported, or assigned to low-SoC/unavailable EV)
      const vehicleMap = new Map(allVehicles.map((v) => [v.id, v]));
      const atRiskOrders = allOrders.filter((o) => {
        if (actor.role !== 'ADMIN' && o.fleetId !== actor.fleetId) return false;
        if (o.status === 'COMPLETED') return false;
        if (['PENDING', 'DELAYED', 'ISSUE_REPORTED'].includes(o.status)) return true;
        if (o.assignedVehicleId) {
          const av = vehicleMap.get(o.assignedVehicleId);
          if (!av || av.currentBatteryPct < 26 || av.status === 'MAINTENANCE' || av.status === 'OFFLINE') {
            return true;
          }
        }
        return false;
      });

      const decisions = runVehicleAllocationOptimizer({
        orders: atRiskOrders,
        vehicles: scopedVehicles.map((v) => ({
          ...v,
          activeOrderCount: allOrders.filter(
            (o) => o.assignedVehicleId === v.id && ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'].includes(o.status),
          ).length,
        })),
        members: memberRows.filter((m) => actor.role === 'ADMIN' || m.fleetId === actor.fleetId),
      });

      // Do NOT silently modify active assignments; store recommendations as PENDING_APPROVAL
      const createdRecs = [];
      for (const d of decisions) {
        const order = atRiskOrders.find((o) => o.id === d.orderId);
        if (!order || !d.selectedVehicleId) continue;
        // Skip unchanged assignments
        if (order.assignedVehicleId === d.selectedVehicleId) continue;

        const [rec] = await db
          .insert(aiRecommendations)
          .values({
            fleetId: order.fleetId,
            recommendationType: 'REOPTIMIZATION',
            triggerEvent: parsed.data.triggerEvent,
            orderId: order.id,
            recommendedVehicleId: d.selectedVehicleId,
            recommendedMemberId: d.selectedMemberId,
            summary: `Reassign ${order.orderCode} to ${d.selectedVehicleCode} (${d.selectedVehicleModel})`,
            rationale: `[${parsed.data.triggerEvent}] ${parsed.data.details ? parsed.data.details + ' — ' : ''}${d.reason}`,
            detailsJson: d,
            status: 'PENDING_APPROVAL',
          })
          .returning();
        createdRecs.push(rec);
      }

      if (createdRecs.length > 0) {
        await notifyFleetManagersAndAdmins({
          fleetId: actor.fleetId,
          title: `Dynamic Fleet Re-Optimization: ${createdRecs.length} proposal(s)`,
          message: `Trigger: ${parsed.data.triggerEvent}. Manager approval is required before updating active delivery assignments.`,
          category: 'REOPTIMIZATION',
          severity: 'WARNING',
        });
        broadcastToFleet(actor.fleetId, 'reoptimization:created', { count: createdRecs.length });
      }

      await logAudit({
        actor,
        action: 'DYNAMIC_REOPTIMIZATION',
        entityType: 'AI_OPTIMIZER',
        metadata: { trigger: parsed.data.triggerEvent, proposals: createdRecs.length },
      });

      res.json({
        triggerEvent: parsed.data.triggerEvent,
        atRiskOrdersEvaluated: atRiskOrders.length,
        proposalsCreated: createdRecs.length,
        recommendations: createdRecs,
      });
    } catch (err) {
      handleServerError(res, err, 'Dynamic re-optimization failed.');
    }
  },
);

apiRouter.get(
  '/ai/recommendations',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const rows = await db
        .select({
          id: aiRecommendations.id,
          fleetId: aiRecommendations.fleetId,
          recommendationType: aiRecommendations.recommendationType,
          triggerEvent: aiRecommendations.triggerEvent,
          orderId: aiRecommendations.orderId,
          orderCode: deliveryOrders.orderCode,
          recommendedVehicleId: aiRecommendations.recommendedVehicleId,
          recommendedVehicleCode: vehicles.vehicleCode,
          recommendedMemberId: aiRecommendations.recommendedMemberId,
          recommendedMemberName: users.fullName,
          summary: aiRecommendations.summary,
          rationale: aiRecommendations.rationale,
          detailsJson: aiRecommendations.detailsJson,
          status: aiRecommendations.status,
          approvedAt: aiRecommendations.approvedAt,
          createdAt: aiRecommendations.createdAt,
        })
        .from(aiRecommendations)
        .leftJoin(deliveryOrders, eq(aiRecommendations.orderId, deliveryOrders.id))
        .leftJoin(vehicles, eq(aiRecommendations.recommendedVehicleId, vehicles.id))
        .leftJoin(deliveryTeamMembers, eq(aiRecommendations.recommendedMemberId, deliveryTeamMembers.id))
        .leftJoin(users, eq(deliveryTeamMembers.userId, users.id))
        .orderBy(desc(aiRecommendations.createdAt));

      const scoped =
        actor.role === 'ADMIN'
          ? rows
          : rows.filter((r) => r.fleetId === actor.fleetId);
      res.json({ recommendations: scoped });
    } catch (err) {
      handleServerError(res, err, 'Failed to load AI recommendations.');
    }
  },
);

apiRouter.post(
  '/ai/recommendations/:id/decision',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    const recId = Number(req.params.id);
    const parsed = z.object({ decision: z.enum(['APPROVE', 'REJECT']) }).safeParse(req.body);
    if (!Number.isInteger(recId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid decision request.' });
      return;
    }
    try {
      const actor = req.authUser!;
      const rows = await db.select().from(aiRecommendations).where(eq(aiRecommendations.id, recId)).limit(1);
      const rec = rows[0];
      if (!rec) {
        res.status(404).json({ error: 'Recommendation not found.' });
        return;
      }
      if (actor.role === 'FLEET_MANAGER' && rec.fleetId !== actor.fleetId) {
        res.status(403).json({ error: 'Cannot approve recommendations outside your fleet.' });
        return;
      }

      if (parsed.data.decision === 'APPROVE' && rec.orderId && rec.recommendedVehicleId) {
        await db
          .update(deliveryOrders)
          .set({
            assignedVehicleId: rec.recommendedVehicleId,
            assignedMemberId: rec.recommendedMemberId,
            status: 'ASSIGNED',
            updatedAt: new Date(),
          })
          .where(eq(deliveryOrders.id, rec.orderId));

        await db.insert(vehicleAssignments).values({
          vehicleId: rec.recommendedVehicleId,
          memberId: rec.recommendedMemberId,
          orderId: rec.orderId,
          assignedByUserId: actor.id,
          assignmentSource: rec.recommendationType === 'REOPTIMIZATION' ? 'REOPTIMIZED' : 'AI_RECOMMENDED',
          reason: rec.rationale,
          status: 'ACTIVE',
        });

        if (rec.recommendedMemberId) {
          const mRows = await db
            .select()
            .from(deliveryTeamMembers)
            .where(eq(deliveryTeamMembers.id, rec.recommendedMemberId))
            .limit(1);
          if (mRows[0]) {
            await createAndPushNotification({
              userId: mRows[0].userId,
              title: 'Updated AI Assignment Approved',
              message: `${rec.summary}. Check your route and vehicle battery before dispatch.`,
              category: 'ASSIGNMENT',
              severity: 'INFO',
              relatedOrderId: rec.orderId,
            });
          }
        }
        broadcastToFleet(rec.fleetId, 'delivery:updated', { orderId: rec.orderId });
      }

      const [updated] = await db
        .update(aiRecommendations)
        .set({
          status: parsed.data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          approvedByUserId: actor.id,
          approvedAt: new Date(),
        })
        .where(eq(aiRecommendations.id, recId))
        .returning();

      await logAudit({
        actor,
        action: `AI_RECOMMENDATION_${parsed.data.decision}`,
        entityType: 'AI_RECOMMENDATION',
        entityId: recId,
      });

      res.json({ recommendation: updated });
    } catch (err) {
      handleServerError(res, err, 'Failed to process recommendation decision.');
    }
  },
);

// ---------------- NOTIFICATIONS ----------------
apiRouter.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.authUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
    res.json({ notifications: rows });
  } catch (err) {
    handleServerError(res, err, 'Failed to load notifications.');
  }
});

apiRouter.patch('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  try {
    const [updated] = await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.authUser!.id)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ notification: updated });
  } catch (err) {
    handleServerError(res, err, 'Failed to mark notification read.');
  }
});

apiRouter.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, req.authUser!.id));
    res.json({ success: true });
  } catch (err) {
    handleServerError(res, err, 'Failed to mark all notifications read.');
  }
});

// ---------------- ANALYTICS & CSV REPORTS ----------------
function computeFleetMetrics(
  vehicleRows: Array<typeof vehicles.$inferSelect>,
  orderRows: Array<typeof deliveryOrders.$inferSelect>,
  stationRows: Array<typeof chargingStations.$inferSelect>,
  slotRows: Array<typeof chargingSlots.$inferSelect>,
  scheduleRows: Array<typeof chargingSchedules.$inferSelect>,
) {
  const totalVehicles = vehicleRows.length;
  const availableVehicles = vehicleRows.filter((v) => v.status === 'AVAILABLE').length;
  const deliveringVehicles = vehicleRows.filter((v) => v.status === 'DELIVERING').length;
  const lowBatteryVehicles = vehicleRows.filter((v) => v.currentBatteryPct < 30).length;
  const chargingVehicles = vehicleRows.filter((v) => v.status === 'CHARGING').length;

  const totalOrders = orderRows.length;
  const completedOrders = orderRows.filter((o) => o.status === 'COMPLETED').length;
  const pendingOrders = orderRows.filter((o) => ['PENDING', 'ASSIGNED', 'ACCEPTED'].includes(o.status)).length;
  const inProgressOrders = orderRows.filter((o) => o.status === 'IN_PROGRESS').length;
  const delayedOrders = orderRows.filter((o) => o.status === 'DELAYED' || o.status === 'ISSUE_REPORTED').length;

  const totalEnergyKwh = Number(
    orderRows
      .reduce((acc, o) => acc + (o.actualEnergyKwh ?? o.estimatedEnergyKwh ?? 0), 0)
      .toFixed(1),
  );
  const totalDistanceKm = Number(
    orderRows.reduce((acc, o) => acc + (o.estimatedDistanceKm ?? 0), 0).toFixed(1),
  );
  const avgEnergyPerKm =
    totalDistanceKm > 0 ? Number((totalEnergyKwh / totalDistanceKm).toFixed(3)) : 0;
  const avgBatteryPct =
    totalVehicles > 0
      ? Number((vehicleRows.reduce((a, v) => a + v.currentBatteryPct, 0) / totalVehicles).toFixed(1))
      : 0;
  const totalSlots = slotRows.length;
  const occupiedSlots = slotRows.filter((s) => s.status === 'OCCUPIED' || s.status === 'RESERVED').length;
  const stationUtilizationPct = totalSlots > 0 ? Math.round((occupiedSlots / totalSlots) * 100) : 0;
  const totalChargingKwh = Number(
    scheduleRows.reduce((a, s) => a + s.energyRequiredKwh, 0).toFixed(1),
  );
  const estimatedEnergySavingsKwh = Number((totalEnergyKwh * 0.142).toFixed(1));
  const completionRatePct =
    totalOrders > 0 ? Number(((completedOrders / totalOrders) * 100).toFixed(1)) : 0;

  return {
    totalVehicles,
    availableVehicles,
    deliveringVehicles,
    chargingVehicles,
    lowBatteryVehicles,
    totalOrders,
    completedOrders,
    pendingOrders,
    inProgressOrders,
    delayedOrders,
    totalEnergyKwh,
    totalDistanceKm,
    avgEnergyPerKm,
    avgBatteryPct,
    stationCount: stationRows.length,
    stationUtilizationPct,
    totalChargingKwh,
    estimatedEnergySavingsKwh,
    completionRatePct,
    vehicleBreakdown: vehicleRows.map((v) => ({
      vehicleCode: v.vehicleCode,
      model: v.model,
      batteryPct: v.currentBatteryPct,
      efficiency: v.energyEfficiencyKwhPerKm,
      status: v.status,
    })),
    statusDistribution: [
      { status: 'Completed', count: completedOrders },
      { status: 'In Progress', count: inProgressOrders },
      { status: 'Pending / Assigned', count: pendingOrders },
      { status: 'Delayed / Issue', count: delayedOrders },
    ],
  };
}

apiRouter.get('/analytics/admin', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  try {
    const [vRows, oRows, sRows, slRows, scRows] = await Promise.all([
      db.select().from(vehicles),
      db.select().from(deliveryOrders),
      db.select().from(chargingStations),
      db.select().from(chargingSlots),
      db.select().from(chargingSchedules),
    ]);
    res.json({
      analytics: computeFleetMetrics(vRows, oRows, sRows, slRows, scRows),
      dataLabel: 'Demo & Live PostgreSQL Records (energy savings are model-estimated)',
    });
  } catch (err) {
    handleServerError(res, err, 'Failed to compute admin analytics.');
  }
});

apiRouter.get(
  '/analytics/manager',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const fleetId = req.authUser!.fleetId;
      const [vRows, oRows, sRows, slRows, scRows] = await Promise.all([
        db.select().from(vehicles),
        db.select().from(deliveryOrders),
        db.select().from(chargingStations),
        db.select().from(chargingSlots),
        db.select().from(chargingSchedules),
      ]);
      const scopedV = fleetId != null ? vRows.filter((v) => v.fleetId === fleetId) : vRows;
      const scopedO = fleetId != null ? oRows.filter((o) => o.fleetId === fleetId) : oRows;
      const scopedIds = new Set(scopedV.map((v) => v.id));
      const scopedSc = scRows.filter((s) => scopedIds.has(s.vehicleId));
      res.json({
        analytics: computeFleetMetrics(scopedV, scopedO, sRows, slRows, scopedSc),
        dataLabel: 'Fleet-scoped PostgreSQL Records',
      });
    } catch (err) {
      handleServerError(res, err, 'Failed to compute manager analytics.');
    }
  },
);

apiRouter.get('/analytics/delivery', requireAuth, async (req: AuthRequest, res) => {
  try {
    const memberId = req.authUser!.teamMemberId;
    if (!memberId) {
      res.json({
        analytics: { assigned: 0, completed: 0, pending: 0, active: 0, vehicle: null, chargingStation: null },
      });
      return;
    }
    const myOrders = await db
      .select()
      .from(deliveryOrders)
      .where(eq(deliveryOrders.assignedMemberId, memberId));
    const mRows = await db
      .select()
      .from(deliveryTeamMembers)
      .where(eq(deliveryTeamMembers.id, memberId))
      .limit(1);
    const vehicleId = mRows[0]?.assignedVehicleId;
    const vehicle = vehicleId
      ? (await db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).limit(1))[0] ?? null
      : null;

    let nearestStation = null;
    if (vehicle) {
      const stations = await db.select().from(chargingStations);
      const slots = await db.select().from(chargingSlots);
      const sorted = stations
        .filter((s) => s.status === 'OPERATIONAL')
        .map((s) => ({
          ...s,
          distanceKm: Number(haversineKm(vehicle.currentLat, vehicle.currentLng, s.lat, s.lng).toFixed(1)),
          availableSlots: slots.filter((sl) => sl.stationId === s.id && sl.status === 'AVAILABLE').length,
        }))
        .sort((a, b) => a.distanceKm - b.distanceKm);
      nearestStation = sorted[0] ?? null;
    }

    res.json({
      analytics: {
        assigned: myOrders.length,
        completed: myOrders.filter((o) => o.status === 'COMPLETED').length,
        pending: myOrders.filter((o) => ['ASSIGNED', 'ACCEPTED', 'DELAYED'].includes(o.status)).length,
        active: myOrders.filter((o) => o.status === 'IN_PROGRESS').length,
        vehicle: vehicle
          ? {
              ...vehicle,
              estimatedRangeKm: Math.round(
                ((vehicle.currentBatteryPct / 100) * vehicle.batteryCapacityKwh) /
                  Math.max(0.08, vehicle.energyEfficiencyKwhPerKm),
              ),
            }
          : null,
        nearestStation,
      },
    });
  } catch (err) {
    handleServerError(res, err, 'Failed to load driver overview.');
  }
});

apiRouter.get(
  '/reports/csv',
  requireAuth,
  requireRole('ADMIN', 'FLEET_MANAGER'),
  async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const rows = await db
        .select({
          orderCode: deliveryOrders.orderCode,
          fleetId: deliveryOrders.fleetId,
          fleetName: fleets.name,
          customerName: deliveryOrders.customerName,
          packageWeightKg: deliveryOrders.packageWeightKg,
          priority: deliveryOrders.priority,
          status: deliveryOrders.status,
          vehicleCode: vehicles.vehicleCode,
          estimatedDistanceKm: deliveryOrders.estimatedDistanceKm,
          estimatedEnergyKwh: deliveryOrders.estimatedEnergyKwh,
          actualEnergyKwh: deliveryOrders.actualEnergyKwh,
          deadline: deliveryOrders.deadline,
        })
        .from(deliveryOrders)
        .innerJoin(fleets, eq(deliveryOrders.fleetId, fleets.id))
        .leftJoin(vehicles, eq(deliveryOrders.assignedVehicleId, vehicles.id));

      const scoped =
        actor.role === 'ADMIN'
          ? rows
          : rows.filter((r) => r.fleetId === actor.fleetId);

      const header = [
        'Order Code',
        'Fleet',
        'Customer',
        'Weight (kg)',
        'Priority',
        'Status',
        'Vehicle',
        'Est. Distance (km)',
        'Est. Energy (kWh)',
        'Actual Energy (kWh)',
        'Deadline',
      ]
        .map(csvCell)
        .join(',');

      const lines = scoped.map((r) =>
        [
          r.orderCode,
          r.fleetName,
          r.customerName,
          r.packageWeightKg,
          r.priority,
          r.status,
          r.vehicleCode ?? 'Unassigned',
          r.estimatedDistanceKm ?? '',
          r.estimatedEnergyKwh ?? '',
          r.actualEnergyKwh ?? 'Estimated',
          new Date(r.deadline).toISOString(),
        ]
          .map(csvCell)
          .join(','),
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="voltsync-deliveries-report.csv"');
      res.send([header, ...lines].join('\n'));
    } catch (err) {
      handleServerError(res, err, 'Failed to export CSV report.');
    }
  },
);

// ---------------- AUDIT LOGS & ADMIN DEMO RESET ----------------
apiRouter.get('/audit', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    res.json({ logs: rows });
  } catch (err) {
    handleServerError(res, err, 'Failed to load audit logs.');
  }
});

apiRouter.post('/admin/reset-demo', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  try {
    const result = await seedDemoData({ reset: true });
    await logAudit({
      actor: req.authUser,
      action: 'ADMIN_RESET_DEMO',
      entityType: 'SYSTEM',
      metadata: result.counts,
    });
    broadcastToAll('analytics:refresh', { reset: true });
    res.json({ message: 'Demo fleet dataset reset successfully.', ...result });
  } catch (err) {
    handleServerError(res, err, 'Failed to reset demo dataset.');
  }
});

// Keep admins notified when Firebase user joins first time
apiRouter.get('/admin/stats-summary', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  try {
    const [vCount, oCount, uCount] = await Promise.all([
      db.select({ id: vehicles.id }).from(vehicles),
      db.select({ id: deliveryOrders.id }).from(deliveryOrders),
      db.select({ id: users.id }).from(users),
    ]);
    broadcastToAdmins('analytics:refresh', {});
    res.json({ vehicles: vCount.length, orders: oCount.length, users: uCount.length });
  } catch (err) {
    handleServerError(res, err, 'Failed to load summary.');
  }
});
