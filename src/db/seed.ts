import { eq, like } from 'drizzle-orm';
import { db } from './index.ts';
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
  energyPredictions,
  aiRecommendations,
  notifications,
  deliveryStatusHistory,
  vehicleMaintenance,
  auditLogs,
} from './schema.ts';
import { hashPassword } from '../server/auth.ts';
import { predictEnergyConsumption } from '../server/ai-engine.ts';

export async function seedDemoData(options: { reset?: boolean } = {}): Promise<{
  seeded: boolean;
  counts: Record<string, number>;
}> {
  if (!options.reset) {
    const existing = await db.select({ id: vehicles.id }).from(vehicles).limit(1);
    if (existing.length > 0) {
      return { seeded: false, counts: {} };
    }
  } else {
    // Clear dependent tables safely in FK order
    await db.delete(auditLogs);
    await db.delete(notifications);
    await db.delete(deliveryStatusHistory);
    await db.delete(vehicleMaintenance);
    await db.delete(aiRecommendations);
    await db.delete(energyPredictions);
    await db.delete(chargingSchedules);
    await db.delete(vehicleAssignments);
    await db.delete(deliveryOrders);
    await db.delete(chargingSlots);
    await db.delete(chargingStations);
    await db.delete(deliveryTeamMembers);
    await db.delete(vehicles);
    // Preserve real Firebase accounts, only reset demo-prefixed accounts
    await db.delete(users).where(like(users.uid, 'demo-%'));
  }

  // 1. Ensure roles
  const roleDefs = [
    { name: 'ADMIN', description: 'Complete platform access across all fleets, charging hubs, users, and AI intelligence.' },
    { name: 'FLEET_MANAGER', description: 'Scoped access to assigned fleet, vehicles, orders, charging schedules, and drivers.' },
    { name: 'DELIVERY_MEMBER', description: 'Personal driver dashboard limited to assigned deliveries and assigned EV.' },
  ];
  for (const r of roleDefs) {
    await db.insert(roles).values(r).onConflictDoNothing();
  }
  const roleRows = await db.select().from(roles);
  const roleIdByName = new Map(roleRows.map((r) => [r.name, r.id]));

  // 2. Fleets (Singapore metro corridor so OSRM routing works cleanly)
  const fleetDefs = [
    {
      code: 'FLT-NORTH',
      name: 'Metro North Hub',
      region: 'North & Woodlands',
      depotAddress: '28 Woodlands Loop, Singapore 738308',
      depotLat: 1.4382,
      depotLng: 103.8063,
    },
    {
      code: 'FLT-DOWNTOWN',
      name: 'Downtown Express',
      region: 'Central & Marina',
      depotAddress: '10 Kallang Avenue, Singapore 339510',
      depotLat: 1.3073,
      depotLng: 103.8618,
    },
    {
      code: 'FLT-HARBOR',
      name: 'Harbor Logistics',
      region: 'Jurong & Pasir Panjang',
      depotAddress: '15 Harbour Drive, Singapore 117608',
      depotLat: 1.2789,
      depotLng: 103.7768,
    },
  ];
  for (const f of fleetDefs) {
    await db.insert(fleets).values(f).onConflictDoNothing();
  }
  const fleetRows = await db.select().from(fleets);
  const fleetByCode = new Map(fleetRows.map((f) => [f.code, f]));
  const northFleet = fleetByCode.get('FLT-NORTH')!;
  const downtownFleet = fleetByCode.get('FLT-DOWNTOWN')!;
  const harborFleet = fleetByCode.get('FLT-HARBOR')!;

  // 3. Users (Admin + 3 Fleet Managers + 10 Delivery Members)
  const adminPass = hashPassword('Admin@1234');
  const managerPass = hashPassword('Manager@1234');
  const driverPass = hashPassword('Driver@1234');

  const upsertUser = async (data: {
    uid: string;
    email: string;
    fullName: string;
    passwordHash: string;
    roleName: string;
    fleetId: number | null;
    phone: string;
  }) => {
    const existing = await db.select().from(users).where(eq(users.email, data.email)).limit(1);
    if (existing[0]) return existing[0];
    const [inserted] = await db
      .insert(users)
      .values({
        uid: data.uid,
        email: data.email,
        fullName: data.fullName,
        passwordHash: data.passwordHash,
        roleId: roleIdByName.get(data.roleName)!,
        fleetId: data.fleetId,
        phone: data.phone,
        emailVerified: true,
        isActive: true,
      })
      .returning();
    return inserted;
  };

  const adminUser = await upsertUser({
    uid: 'demo-admin-001',
    email: 'admin@evsmartflow.ai',
    fullName: 'Elena Vance',
    passwordHash: adminPass,
    roleName: 'ADMIN',
    fleetId: null,
    phone: '+65 6100 2000',
  });

  const mgrNorth = await upsertUser({
    uid: 'demo-mgr-001',
    email: 'manager.north@evsmartflow.ai',
    fullName: 'Marcus Tan',
    passwordHash: managerPass,
    roleName: 'FLEET_MANAGER',
    fleetId: northFleet.id,
    phone: '+65 6100 2011',
  });

  const mgrDowntown = await upsertUser({
    uid: 'demo-mgr-002',
    email: 'manager.downtown@evsmartflow.ai',
    fullName: 'Priya Nair',
    passwordHash: managerPass,
    roleName: 'FLEET_MANAGER',
    fleetId: downtownFleet.id,
    phone: '+65 6100 2012',
  });

  const mgrHarbor = await upsertUser({
    uid: 'demo-mgr-003',
    email: 'manager.harbor@evsmartflow.ai',
    fullName: 'Daniel Lim',
    passwordHash: managerPass,
    roleName: 'FLEET_MANAGER',
    fleetId: harborFleet.id,
    phone: '+65 6100 2013',
  });

  // 4. Vehicles (10 EVs across 3 fleets with varied battery SoC)
  const vehicleDefs = [
    { code: 'EV-001', reg: 'SGX-8011E', model: 'Rivian EDV 700', fleetId: northFleet.id, cap: 135, soc: 88, payload: 1250, eff: 0.28, loc: 'Woodlands Depot', lat: 1.4382, lng: 103.8063, status: 'AVAILABLE', cond: 'GOOD', odo: 14820, health: 98 },
    { code: 'EV-002', reg: 'SGX-8024E', model: 'Ford E-Transit', fleetId: northFleet.id, cap: 68, soc: 24, payload: 1400, eff: 0.24, loc: 'Yishun Industrial', lat: 1.4256, lng: 103.8358, status: 'CHARGING', cond: 'GOOD', odo: 22190, health: 95 },
    { code: 'EV-003', reg: 'SGX-8038E', model: 'Mercedes eSprinter', fleetId: northFleet.id, cap: 113, soc: 71, payload: 1180, eff: 0.26, loc: 'Ang Mo Kio Hub', lat: 1.3691, lng: 103.8454, status: 'DELIVERING', cond: 'GOOD', odo: 19040, health: 97 },
    { code: 'EV-004', reg: 'SGX-8049E', model: 'BYD T3 EV', fleetId: downtownFleet.id, cap: 45, soc: 92, payload: 700, eff: 0.17, loc: 'Kallang Depot', lat: 1.3073, lng: 103.8618, status: 'AVAILABLE', cond: 'GOOD', odo: 9410, health: 99 },
    { code: 'EV-005', reg: 'SGX-8052E', model: 'BrightDrop Zevo 600', fleetId: downtownFleet.id, cap: 120, soc: 34, payload: 1050, eff: 0.25, loc: 'Orchard Central', lat: 1.3007, lng: 103.8396, status: 'AVAILABLE', cond: 'DUE_SOON', odo: 28750, health: 92 },
    { code: 'EV-006', reg: 'SGX-8067E', model: 'Tata Ace EV', fleetId: downtownFleet.id, cap: 40, soc: 63, payload: 600, eff: 0.15, loc: 'Marina Bay', lat: 1.2815, lng: 103.8636, status: 'DELIVERING', cond: 'GOOD', odo: 12300, health: 98 },
    { code: 'EV-007', reg: 'SGX-8073E', model: 'Ford E-Transit', fleetId: downtownFleet.id, cap: 68, soc: 19, payload: 1400, eff: 0.24, loc: 'Bugis Junction', lat: 1.2994, lng: 103.8551, status: 'AVAILABLE', cond: 'GOOD', odo: 16610, health: 96 },
    { code: 'EV-008', reg: 'SGX-8085E', model: 'Mercedes eSprinter', fleetId: harborFleet.id, cap: 113, soc: 81, payload: 1200, eff: 0.26, loc: 'Pasir Panjang', lat: 1.2789, lng: 103.7768, status: 'AVAILABLE', cond: 'GOOD', odo: 11220, health: 98 },
    { code: 'EV-009', reg: 'SGX-8091E', model: 'Rivian EDV 700', fleetId: harborFleet.id, cap: 135, soc: 56, payload: 1250, eff: 0.29, loc: 'Jurong East', lat: 1.3331, lng: 103.7436, status: 'DELIVERING', cond: 'GOOD', odo: 24500, health: 94 },
    { code: 'EV-010', reg: 'SGX-8106E', model: 'BYD T3 EV', fleetId: harborFleet.id, cap: 45, soc: 41, payload: 700, eff: 0.18, loc: 'Clementi Hub', lat: 1.3151, lng: 103.7652, status: 'MAINTENANCE', cond: 'SERVICE_REQUIRED', odo: 35800, health: 89 },
  ];

  const vehicleRows = [];
  for (const v of vehicleDefs) {
    const existing = await db.select().from(vehicles).where(eq(vehicles.vehicleCode, v.code)).limit(1);
    if (existing[0]) {
      vehicleRows.push(existing[0]);
      continue;
    }
    const [inserted] = await db
      .insert(vehicles)
      .values({
        vehicleCode: v.code,
        registrationNumber: v.reg,
        model: v.model,
        fleetId: v.fleetId,
        batteryCapacityKwh: v.cap,
        currentBatteryPct: v.soc,
        maxPayloadKg: v.payload,
        energyEfficiencyKwhPerKm: v.eff,
        currentLocationName: v.loc,
        currentLat: v.lat,
        currentLng: v.lng,
        status: v.status,
        maintenanceCondition: v.cond,
        odometerKm: v.odo,
        batteryHealthPct: v.health,
        dataSource: 'DEMO',
      })
      .returning();
    vehicleRows.push(inserted);
  }

  // 5. 10 Delivery Team Members
  const driverNames = [
    ['Arjun Mehta', northFleet.id, 'DRV-101', 'SG-DL-4401', vehicleRows[0].id, 'AVAILABLE', 42],
    ['Wei Ming Chen', northFleet.id, 'DRV-102', 'SG-DL-4402', vehicleRows[1].id, 'AVAILABLE', 38],
    ['Nurul Aisha', northFleet.id, 'DRV-103', 'SG-DL-4403', vehicleRows[2].id, 'ON_DELIVERY', 51],
    ['Rohan Kapoor', downtownFleet.id, 'DRV-104', 'SG-DL-4404', vehicleRows[3].id, 'AVAILABLE', 34],
    ['Chloe Wong', downtownFleet.id, 'DRV-105', 'SG-DL-4405', vehicleRows[4].id, 'AVAILABLE', 47],
    ['Amir Hassan', downtownFleet.id, 'DRV-106', 'SG-DL-4406', vehicleRows[5].id, 'ON_DELIVERY', 29],
    ['Sienna Patel', downtownFleet.id, 'DRV-107', 'SG-DL-4407', vehicleRows[6].id, 'AVAILABLE', 36],
    ['Lucas Ong', harborFleet.id, 'DRV-108', 'SG-DL-4408', vehicleRows[7].id, 'AVAILABLE', 53],
    ['Maya Krishnan', harborFleet.id, 'DRV-109', 'SG-DL-4409', vehicleRows[8].id, 'ON_DELIVERY', 40],
    ['Kevin Goh', harborFleet.id, 'DRV-110', 'SG-DL-4410', vehicleRows[9].id, 'OFF_DUTY', 22],
  ] as const;

  const memberRows = [];
  for (let i = 0; i < driverNames.length; i++) {
    const [fullName, fleetId, empCode, license, vehicleId, avail, completed] = driverNames[i];
    const u = await upsertUser({
      uid: `demo-drv-${String(i + 1).padStart(3, '0')}`,
      email: `driver${i + 1}@evsmartflow.ai`,
      fullName,
      passwordHash: driverPass,
      roleName: 'DELIVERY_MEMBER',
      fleetId,
      phone: `+65 9800 10${String(i + 10)}`,
    });
    const existingM = await db
      .select()
      .from(deliveryTeamMembers)
      .where(eq(deliveryTeamMembers.userId, u.id))
      .limit(1);
    if (existingM[0]) {
      memberRows.push({ ...existingM[0], fullName, userRecord: u });
      continue;
    }
    const [insertedM] = await db
      .insert(deliveryTeamMembers)
      .values({
        userId: u.id,
        fleetId,
        employeeCode: empCode,
        licenseNumber: license,
        assignedVehicleId: vehicleId,
        availabilityStatus: avail,
        completedCount: completed,
        rating: Number((4.6 + (i % 4) * 0.1).toFixed(1)),
      })
      .returning();
    memberRows.push({ ...insertedM, fullName, userRecord: u });
  }

  // 6. 5 Charging Stations + Slots
  const stationDefs = [
    { code: 'CHG-NORTH-01', name: 'Woodlands Solar Superhub', addr: '22 Woodlands Link, Singapore', fleetId: northFleet.id, lat: 1.4418, lng: 103.8129, slots: 4, power: 150, type: 'DC_FAST', cost: 0.34 },
    { code: 'CHG-CENTRAL-02', name: 'Kallang Fleet Charge Plaza', addr: '14 Stadium Road, Singapore', fleetId: downtownFleet.id, lat: 1.3036, lng: 103.8742, slots: 4, power: 120, type: 'DC_FAST', cost: 0.36 },
    { code: 'CHG-MARINA-03', name: 'Marina South DC Station', addr: '8 Marina Gardens Dr, Singapore', fleetId: downtownFleet.id, lat: 1.2799, lng: 103.8648, slots: 3, power: 50, type: 'DC_STANDARD', cost: 0.29 },
    { code: 'CHG-HARBOR-04', name: 'Pasir Panjang Port Chargers', addr: '33 Harbour Drive, Singapore', fleetId: harborFleet.id, lat: 1.2768, lng: 103.7825, slots: 4, power: 150, type: 'DC_FAST', cost: 0.31 },
    { code: 'CHG-WEST-05', name: 'Jurong West AC Depot', addr: '45 Boon Lay Way, Singapore', fleetId: harborFleet.id, lat: 1.3396, lng: 103.7064, slots: 3, power: 22, type: 'AC_LEVEL2', cost: 0.22 },
  ];

  const stationRows = [];
  const allSlotRows = [];
  for (const s of stationDefs) {
    const existingS = await db
      .select()
      .from(chargingStations)
      .where(eq(chargingStations.stationCode, s.code))
      .limit(1);
    let st = existingS[0];
    if (!st) {
      [st] = await db
        .insert(chargingStations)
        .values({
          stationCode: s.code,
          name: s.name,
          address: s.addr,
          fleetId: s.fleetId,
          lat: s.lat,
          lng: s.lng,
          totalSlots: s.slots,
          maxPowerKw: s.power,
          chargerType: s.type,
          costPerKwh: s.cost,
          status: 'OPERATIONAL',
        })
        .returning();
    }
    stationRows.push(st);
    for (let k = 1; k <= s.slots; k++) {
      const slotNum = `S${k}`;
      const status = s.code === 'CHG-NORTH-01' && k === 1 ? 'OCCUPIED' : 'AVAILABLE';
      await db
        .insert(chargingSlots)
        .values({
          stationId: st.id,
          slotNumber: slotNum,
          powerKw: s.power,
          connectorType: s.type === 'AC_LEVEL2' ? 'TYPE2' : 'CCS2',
          status,
        })
        .onConflictDoNothing();
    }
    const slots = await db
      .select()
      .from(chargingSlots)
      .where(eq(chargingSlots.stationId, st.id));
    allSlotRows.push(...slots);
  }

  // 7. 20 Delivery Orders across statuses & fleets
  const now = Date.now();
  const hours = (h: number) => new Date(now + h * 3600 * 1000);
  const orderSpecs: Array<{
    code: string;
    fleetId: number;
    customer: string;
    pkg: string;
    wt: number;
    pAddr: string;
    pLat: number;
    pLng: number;
    dAddr: string;
    dLat: number;
    dLng: number;
    prio: string;
    deadline: Date;
    status: string;
    vIdx: number | null;
    mIdx: number | null;
    dist: number;
    dur: number;
    estKwh: number;
    actKwh?: number;
    issue?: string;
  }> = [
    // North fleet (7 orders)
    { code: 'ORD-2401', fleetId: northFleet.id, customer: 'BioMed Labs SG', pkg: 'Cold-chain diagnostics (6 crates)', wt: 240, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Sembawang Science Park', dLat: 1.4522, dLng: 103.8292, prio: 'URGENT', deadline: hours(2), status: 'IN_PROGRESS', vIdx: 2, mIdx: 2, dist: 6.4, dur: 18, estKwh: 2.3 },
    { code: 'ORD-2402', fleetId: northFleet.id, customer: 'NorthPoint Retail', pkg: 'Electronics replenishment', wt: 390, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Yishun Ave 2', dLat: 1.4293, dLng: 103.8358, prio: 'HIGH', deadline: hours(4), status: 'ASSIGNED', vIdx: 0, mIdx: 0, dist: 5.8, dur: 16, estKwh: 2.1 },
    { code: 'ORD-2403', fleetId: northFleet.id, customer: 'Bishan Fresh Co-op', pkg: 'Organic produce pallets', wt: 520, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Bishan Junction 8', dLat: 1.3508, dLng: 103.8485, prio: 'HIGH', deadline: hours(5), status: 'PENDING', vIdx: null, mIdx: null, dist: 14.2, dur: 29, estKwh: 4.9 },
    { code: 'ORD-2404', fleetId: northFleet.id, customer: 'AMK Micro Devices', pkg: 'Precision components', wt: 180, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Ang Mo Kio TechPlace', dLat: 1.3691, dLng: 103.8548, prio: 'MEDIUM', deadline: hours(6), status: 'PENDING', vIdx: null, mIdx: null, dist: 12.1, dur: 25, estKwh: 3.7 },
    { code: 'ORD-2405', fleetId: northFleet.id, customer: 'Causeway Pharma', pkg: 'Sterile medical packs', wt: 110, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Marsiling Lane', dLat: 1.4408, dLng: 103.7767, prio: 'MEDIUM', deadline: hours(-6), status: 'COMPLETED', vIdx: 0, mIdx: 0, dist: 4.9, dur: 14, estKwh: 1.7, actKwh: 1.62 },
    { code: 'ORD-2406', fleetId: northFleet.id, customer: 'Seletar Aero Parts', pkg: 'Avionics enclosure', wt: 440, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Seletar Aerospace Park', dLat: 1.4148, dLng: 103.8686, prio: 'HIGH', deadline: hours(-2), status: 'COMPLETED', vIdx: 2, mIdx: 2, dist: 11.8, dur: 24, estKwh: 4.1, actKwh: 3.95 },
    { code: 'ORD-2407', fleetId: northFleet.id, customer: 'Serangoon Hardware', pkg: 'Solar mounting brackets', wt: 620, pAddr: 'Woodlands Depot', pLat: 1.4382, pLng: 103.8063, dAddr: 'Serangoon Central', dLat: 1.3511, dLng: 103.8726, prio: 'LOW', deadline: hours(8), status: 'DELAYED', vIdx: 1, mIdx: 1, dist: 16.5, dur: 34, estKwh: 5.5, issue: 'Vehicle EV-002 paused for DC charging at 24% SoC.' },

    // Downtown fleet (7 orders)
    { code: 'ORD-2408', fleetId: downtownFleet.id, customer: 'Marina Financial Tower', pkg: 'Enterprise server racks', wt: 310, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Marina Boulevard', dLat: 1.2799, dLng: 103.8542, prio: 'URGENT', deadline: hours(1.5), status: 'IN_PROGRESS', vIdx: 5, mIdx: 5, dist: 5.2, dur: 17, estKwh: 1.3 },
    { code: 'ORD-2409', fleetId: downtownFleet.id, customer: 'Orchard Atelier', pkg: 'Boutique apparel shipment', wt: 145, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Orchard Road', dLat: 1.3048, dLng: 103.8318, prio: 'HIGH', deadline: hours(3), status: 'ACCEPTED', vIdx: 3, mIdx: 3, dist: 6.1, dur: 19, estKwh: 1.6 },
    { code: 'ORD-2410', fleetId: downtownFleet.id, customer: 'Raffles Print House', pkg: 'Architectural catalogs', wt: 260, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Raffles Quay', dLat: 1.2815, dLng: 103.8518, prio: 'MEDIUM', deadline: hours(5), status: 'PENDING', vIdx: null, mIdx: null, dist: 4.8, dur: 15, estKwh: 1.2 },
    { code: 'ORD-2411', fleetId: downtownFleet.id, customer: 'Novena Health Hub', pkg: 'Pharmacy restock', wt: 190, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Novena Square', dLat: 1.3204, dLng: 103.8438, prio: 'URGENT', deadline: hours(2.5), status: 'PENDING', vIdx: null, mIdx: null, dist: 4.5, dur: 14, estKwh: 1.3 },
    { code: 'ORD-2412', fleetId: downtownFleet.id, customer: 'Suntec Events Group', pkg: 'AV lighting fixtures', wt: 540, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Temasek Boulevard', dLat: 1.2948, dLng: 103.8589, prio: 'MEDIUM', deadline: hours(-8), status: 'COMPLETED', vIdx: 4, mIdx: 4, dist: 3.6, dur: 12, estKwh: 1.4, actKwh: 1.31 },
    { code: 'ORD-2413', fleetId: downtownFleet.id, customer: 'Chinatown Grocers', pkg: 'Dry pantry cartons', wt: 320, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Pagoda Street', dLat: 1.2836, dLng: 103.8442, prio: 'LOW', deadline: hours(-12), status: 'COMPLETED', vIdx: 3, mIdx: 3, dist: 5.4, dur: 18, estKwh: 1.4, actKwh: 1.38 },
    { code: 'ORD-2414', fleetId: downtownFleet.id, customer: 'Bugis Coffee Roasters', pkg: 'Whole bean sacks', wt: 210, pAddr: 'Kallang Depot', pLat: 1.3073, pLng: 103.8618, dAddr: 'Victoria Street', dLat: 1.2996, dLng: 103.8555, prio: 'HIGH', deadline: hours(3.5), status: 'ASSIGNED', vIdx: 6, mIdx: 6, dist: 2.9, dur: 11, estKwh: 0.9 },

    // Harbor fleet (6 orders)
    { code: 'ORD-2415', fleetId: harborFleet.id, customer: 'Tuas Marine Tech', pkg: 'Hydraulic valves & sensors', wt: 680, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'Jurong Pier Way', dLat: 1.3208, dLng: 103.7024, prio: 'URGENT', deadline: hours(2.5), status: 'IN_PROGRESS', vIdx: 8, mIdx: 8, dist: 12.6, dur: 27, estKwh: 4.8 },
    { code: 'ORD-2416', fleetId: harborFleet.id, customer: 'NUS Innovation Lab', pkg: 'Robotics battery modules', wt: 280, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'Kent Ridge Crescent', dLat: 1.2966, dLng: 103.7764, prio: 'HIGH', deadline: hours(4.5), status: 'ASSIGNED', vIdx: 7, mIdx: 7, dist: 3.8, dur: 12, estKwh: 1.3 },
    { code: 'ORD-2417', fleetId: harborFleet.id, customer: 'VivoCity Lifestyle', pkg: 'Homeware pallet', wt: 410, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'HarbourFront Walk', dLat: 1.2644, dLng: 103.8222, prio: 'MEDIUM', deadline: hours(6), status: 'PENDING', vIdx: null, mIdx: null, dist: 7.4, dur: 18, estKwh: 2.5 },
    { code: 'ORD-2418', fleetId: harborFleet.id, customer: 'Clementi Optics', pkg: 'Optical calibration kit', wt: 120, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'Clementi Ave 3', dLat: 1.3151, dLng: 103.7652, prio: 'LOW', deadline: hours(-5), status: 'COMPLETED', vIdx: 7, mIdx: 7, dist: 6.2, dur: 16, estKwh: 2.1, actKwh: 1.98 },
    { code: 'ORD-2419', fleetId: harborFleet.id, customer: 'Jurong Cold Storage', pkg: 'Chilled logistics boxes', wt: 790, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'Boon Lay Way', dLat: 1.3391, dLng: 103.7061, prio: 'HIGH', deadline: hours(5.5), status: 'PENDING', vIdx: null, mIdx: null, dist: 14.8, dur: 30, estKwh: 5.8 },
    { code: 'ORD-2420', fleetId: harborFleet.id, customer: 'West Coast Marine', pkg: 'Deck lighting spares', wt: 230, pAddr: 'Pasir Panjang Depot', pLat: 1.2789, pLng: 103.7768, dAddr: 'West Coast Ferry Rd', dLat: 1.2942, dLng: 103.7618, prio: 'MEDIUM', deadline: hours(-1), status: 'ISSUE_REPORTED', vIdx: 9, mIdx: 9, dist: 4.1, dur: 13, estKwh: 1.2, issue: 'Tire pressure sensor alert reported on EV-010; awaiting inspection.' },
  ];

  const orderRows = [];
  for (const o of orderSpecs) {
    const existingO = await db.select().from(deliveryOrders).where(eq(deliveryOrders.orderCode, o.code)).limit(1);
    if (existingO[0]) {
      orderRows.push(existingO[0]);
      continue;
    }
    const [insertedO] = await db
      .insert(deliveryOrders)
      .values({
        orderCode: o.code,
        fleetId: o.fleetId,
        customerName: o.customer,
        customerPhone: '+65 6555 0199',
        packageDetails: o.pkg,
        packageWeightKg: o.wt,
        pickupAddress: o.pAddr,
        pickupLat: o.pLat,
        pickupLng: o.pLng,
        deliveryAddress: o.dAddr,
        deliveryLat: o.dLat,
        deliveryLng: o.dLng,
        priority: o.prio,
        deadline: o.deadline,
        status: o.status,
        assignedVehicleId: o.vIdx != null ? vehicleRows[o.vIdx].id : null,
        assignedMemberId: o.mIdx != null ? memberRows[o.mIdx].id : null,
        estimatedDistanceKm: o.dist,
        estimatedDurationMin: o.dur,
        estimatedEnergyKwh: o.estKwh,
        actualEnergyKwh: o.actKwh ?? null,
        issueNotes: o.issue ?? null,
        createdByUserId:
          o.fleetId === northFleet.id
            ? mgrNorth.id
            : o.fleetId === downtownFleet.id
              ? mgrDowntown.id
              : mgrHarbor.id,
        completedAt: o.status === 'COMPLETED' ? hours(-1) : null,
      })
      .returning();
    orderRows.push(insertedO);

    await db.insert(deliveryStatusHistory).values({
      orderId: insertedO.id,
      previousStatus: null,
      newStatus: o.status,
      changedByUserId: adminUser.id,
      notes: o.issue ?? `Initial demo order state: ${o.status}`,
    });

    if (o.vIdx != null) {
      await db.insert(vehicleAssignments).values({
        vehicleId: vehicleRows[o.vIdx].id,
        memberId: o.mIdx != null ? memberRows[o.mIdx].id : null,
        orderId: insertedO.id,
        assignedByUserId: adminUser.id,
        assignmentSource: 'AI_RECOMMENDED',
        reason: `Balanced energy cost and SoC reserve for ${o.code}.`,
        predictedEnergyKwh: o.estKwh,
        expectedRemainingBatteryPct: Math.max(18, vehicleRows[o.vIdx].currentBatteryPct - 8),
        status: o.status === 'COMPLETED' ? 'COMPLETED' : 'ACTIVE',
      });
    }
  }

  // 8. Seed initial charging schedules for low-SoC vehicles
  const northSt = stationRows[0];
  const centralSt = stationRows[1];
  const northSlot = allSlotRows.find((s) => s.stationId === northSt.id && s.slotNumber === 'S1');
  const centralSlot = allSlotRows.find((s) => s.stationId === centralSt.id && s.slotNumber === 'S1');

  await db.insert(chargingSchedules).values([
    {
      vehicleId: vehicleRows[1].id, // EV-002 (24%)
      stationId: northSt.id,
      slotId: northSlot?.id ?? null,
      startBatteryPct: 24,
      targetBatteryPct: 85,
      energyRequiredKwh: 47.14,
      estimatedDurationMin: 34,
      scheduledStart: new Date(now - 10 * 60000),
      scheduledEnd: new Date(now + 24 * 60000),
      priority: 'CRITICAL',
      status: 'IN_PROGRESS',
      chargingEfficiency: 0.88,
      source: 'AI_OPTIMIZER',
      notes: 'Fast charging active at Woodlands Solar Superhub (150 kW CCS2).',
    },
    {
      vehicleId: vehicleRows[6].id, // EV-007 (19%)
      stationId: centralSt.id,
      slotId: centralSlot?.id ?? null,
      startBatteryPct: 19,
      targetBatteryPct: 85,
      energyRequiredKwh: 51.0,
      estimatedDurationMin: 42,
      scheduledStart: new Date(now + 15 * 60000),
      scheduledEnd: new Date(now + 57 * 60000),
      priority: 'CRITICAL',
      status: 'SCHEDULED',
      chargingEfficiency: 0.88,
      source: 'AI_OPTIMIZER',
      notes: 'Queued ahead of downtown evening dispatch window.',
    },
  ]);

  // 9. Maintenance log for EV-010
  await db.insert(vehicleMaintenance).values({
    vehicleId: vehicleRows[9].id,
    reportedByUserId: memberRows[9].userRecord.id,
    issueType: 'TIRES',
    description: 'Rear left TPMS warning triggered during harbor run. Needs pressure check and sensor calibration.',
    severity: 'HIGH',
    status: 'IN_SERVICE',
  });

  // 10. Baseline ML Energy Predictions
  for (const v of vehicleRows.slice(0, 4)) {
    const pred = predictEnergyConsumption({
      batteryCapacityKwh: v.batteryCapacityKwh,
      currentBatteryPct: v.currentBatteryPct,
      efficiencyKwhPerKm: v.energyEfficiencyKwhPerKm,
      vehicleModel: v.model,
      distanceKm: 18,
      durationMin: 32,
      payloadKg: 350,
      maxPayloadKg: v.maxPayloadKg,
      trafficCondition: 'MODERATE',
      roadCondition: 'URBAN_STOP_GO',
      elevationGainM: 14,
    });
    await db.insert(energyPredictions).values({
      vehicleId: v.id,
      modelName: pred.modelName,
      isSimulatedTraining: true,
      inputsJson: { distanceKm: 18, payloadKg: 350, trafficCondition: 'MODERATE', roadCondition: 'URBAN_STOP_GO' },
      predictedEnergyKwh: pred.predictedEnergyKwh,
      batteryPctConsumed: pred.batteryPctConsumed,
      expectedRemainingPct: pred.expectedRemainingPct,
      estimatedRemainingRangeKm: pred.estimatedRemainingRangeKm,
      maeKwh: pred.metrics.maeKwh,
      rmseKwh: pred.metrics.rmseKwh,
      r2Score: pred.metrics.r2Score,
    });
  }

  // 11. Sample AI Recommendation pending approval
  await db.insert(aiRecommendations).values({
    fleetId: downtownFleet.id,
    recommendationType: 'REOPTIMIZATION',
    triggerEvent: 'LOW_BATTERY_DROP',
    orderId: orderRows[13].id, // ORD-2414 assigned to EV-007 (19%)
    recommendedVehicleId: vehicleRows[3].id, // EV-004 (92%)
    recommendedMemberId: memberRows[3].id,
    summary: 'Reassign ORD-2414 from EV-007 (19% SoC) to EV-004 (92% SoC)',
    rationale: 'EV-007 battery reserve is critical after prior urban stop-go leg. EV-004 is idle at Kallang Depot with 92% charge and sufficient payload (700 kg vs 210 kg order). Manager approval required before modifying assignment.',
    status: 'PENDING_APPROVAL',
  });

  // 12. Role-specific Notifications
  await db.insert(notifications).values([
    {
      userId: adminUser.id,
      title: 'Critical Fleet Battery Alert',
      message: 'EV-007 (Downtown Express) reached 19% SoC. Charging slot S1 reserved at Kallang Fleet Charge Plaza.',
      category: 'LOW_BATTERY',
      severity: 'CRITICAL',
    },
    {
      userId: adminUser.id,
      title: 'Maintenance Ticket Active',
      message: 'EV-010 (Harbor Logistics) is in service for a reported tire pressure sensor fault.',
      category: 'SYSTEM',
      severity: 'WARNING',
    },
    {
      userId: mgrDowntown.id,
      title: 'AI Re-Optimization Pending Approval',
      message: 'Recommended reassignment of ORD-2414 from EV-007 (19%) to EV-004 (92%). Review in AI Assignment.',
      category: 'REOPTIMIZATION',
      severity: 'WARNING',
      relatedOrderId: orderRows[13].id,
    },
    {
      userId: mgrNorth.id,
      title: 'EV-002 DC Fast Charging Started',
      message: 'EV-002 is charging at Woodlands Solar Superhub (S1). Estimated 85% completion in 24 min.',
      category: 'CHARGING',
      severity: 'INFO',
    },
    {
      userId: mgrHarbor.id,
      title: 'Issue Reported on ORD-2420',
      message: 'Kevin Goh reported a tire pressure alert on EV-010. Please assign backup EV for delayed route.',
      category: 'DELAY',
      severity: 'CRITICAL',
      relatedOrderId: orderRows[19].id,
    },
    {
      userId: memberRows[0].userRecord.id,
      title: 'New Delivery Assigned: ORD-2402',
      message: 'Pickup at Woodlands Depot to NorthPoint Retail (390 kg). Battery EV-001 at 88%.',
      category: 'ASSIGNMENT',
      severity: 'INFO',
      relatedOrderId: orderRows[1].id,
    },
    {
      userId: memberRows[6].userRecord.id,
      title: 'Charging Recommended Before Next Leg',
      message: 'EV-007 is at 19% SoC. Navigate to Kallang Fleet Charge Plaza (Slot S1 reserved).',
      category: 'CHARGING',
      severity: 'CRITICAL',
    },
  ]);

  await db.insert(auditLogs).values({
    actorUserId: adminUser.id,
    actorEmail: adminUser.email,
    actorRole: 'ADMIN',
    action: options.reset ? 'DEMO_DATA_RESET' : 'DEMO_DATA_SEEDED',
    entityType: 'SYSTEM',
    entityId: 'demo-seed',
    metadataJson: { vehicles: vehicleRows.length, orders: orderRows.length, stations: stationRows.length },
  });

  return {
    seeded: true,
    counts: {
      fleets: fleetRows.length,
      vehicles: vehicleRows.length,
      members: memberRows.length,
      stations: stationRows.length,
      orders: orderRows.length,
    },
  };
}
