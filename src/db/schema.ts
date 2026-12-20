import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// 1. roles
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(), // 'ADMIN' | 'FLEET_MANAGER' | 'DELIVERY_MEMBER'
  description: text('description').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. fleets
export const fleets = pgTable('fleets', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  region: text('region').notNull(),
  depotAddress: text('depot_address').notNull(),
  depotLat: doublePrecision('depot_lat').notNull(),
  depotLng: doublePrecision('depot_lng').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 3. users
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(), // Firebase UID or internal UUID for email/password accounts
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash'), // scrypt salt:hash for email/password auth
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    fleetId: integer('fleet_id').references(() => fleets.id),
    phone: text('phone'),
    avatarUrl: text('avatar_url'),
    isActive: boolean('is_active').default(true).notNull(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    verificationToken: text('verification_token'),
    resetToken: text('reset_token'),
    resetTokenExpiresAt: timestamp('reset_token_expires_at'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_role_idx').on(table.roleId),
    index('users_fleet_idx').on(table.fleetId),
  ],
);

// 4. vehicles
export const vehicles = pgTable(
  'vehicles',
  {
    id: serial('id').primaryKey(),
    vehicleCode: text('vehicle_code').notNull().unique(),
    registrationNumber: text('registration_number').notNull().unique(),
    model: text('model').notNull(),
    fleetId: integer('fleet_id')
      .references(() => fleets.id)
      .notNull(),
    batteryCapacityKwh: doublePrecision('battery_capacity_kwh').notNull(),
    currentBatteryPct: doublePrecision('current_battery_pct').notNull(),
    maxPayloadKg: doublePrecision('max_payload_kg').notNull(),
    energyEfficiencyKwhPerKm: doublePrecision('energy_efficiency_kwh_per_km').notNull(),
    currentLocationName: text('current_location_name').notNull(),
    currentLat: doublePrecision('current_lat').notNull(),
    currentLng: doublePrecision('current_lng').notNull(),
    status: text('status').notNull().default('AVAILABLE'), // 'AVAILABLE' | 'DELIVERING' | 'CHARGING' | 'MAINTENANCE' | 'OFFLINE'
    maintenanceCondition: text('maintenance_condition').notNull().default('GOOD'), // 'GOOD' | 'DUE_SOON' | 'SERVICE_REQUIRED'
    odometerKm: doublePrecision('odometer_km').default(0).notNull(),
    batteryHealthPct: doublePrecision('battery_health_pct').default(98).notNull(),
    dataSource: text('data_source').default('DEMO').notNull(), // 'DEMO' | 'ACTUAL' | 'TELEMATICS'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('vehicles_fleet_idx').on(table.fleetId),
    index('vehicles_status_idx').on(table.status),
  ],
);

// 5. delivery_team_members
export const deliveryTeamMembers = pgTable(
  'delivery_team_members',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    fleetId: integer('fleet_id')
      .references(() => fleets.id)
      .notNull(),
    employeeCode: text('employee_code').notNull().unique(),
    licenseNumber: text('license_number').notNull(),
    assignedVehicleId: integer('assigned_vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    availabilityStatus: text('availability_status').notNull().default('AVAILABLE'), // 'AVAILABLE' | 'ON_DELIVERY' | 'OFF_DUTY'
    completedCount: integer('completed_count').default(0).notNull(),
    rating: doublePrecision('rating').default(4.8).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('dtm_fleet_idx').on(table.fleetId)],
);

// 6. delivery_orders
export const deliveryOrders = pgTable(
  'delivery_orders',
  {
    id: serial('id').primaryKey(),
    orderCode: text('order_code').notNull().unique(),
    fleetId: integer('fleet_id')
      .references(() => fleets.id)
      .notNull(),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone'),
    packageDetails: text('package_details').notNull(),
    packageWeightKg: doublePrecision('package_weight_kg').notNull(),
    pickupAddress: text('pickup_address').notNull(),
    pickupLat: doublePrecision('pickup_lat').notNull(),
    pickupLng: doublePrecision('pickup_lng').notNull(),
    deliveryAddress: text('delivery_address').notNull(),
    deliveryLat: doublePrecision('delivery_lat').notNull(),
    deliveryLng: doublePrecision('delivery_lng').notNull(),
    priority: text('priority').notNull().default('MEDIUM'), // 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
    deadline: timestamp('deadline').notNull(),
    status: text('status').notNull().default('PENDING'), // 'PENDING' | 'ASSIGNED' | 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DELAYED' | 'ISSUE_REPORTED'
    assignedVehicleId: integer('assigned_vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    assignedMemberId: integer('assigned_member_id').references(() => deliveryTeamMembers.id, {
      onDelete: 'set null',
    }),
    estimatedDistanceKm: doublePrecision('estimated_distance_km'),
    estimatedDurationMin: doublePrecision('estimated_duration_min'),
    estimatedEnergyKwh: doublePrecision('estimated_energy_kwh'),
    actualEnergyKwh: doublePrecision('actual_energy_kwh'),
    issueNotes: text('issue_notes'),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('orders_fleet_idx').on(table.fleetId),
    index('orders_status_idx').on(table.status),
    index('orders_member_idx').on(table.assignedMemberId),
    index('orders_vehicle_idx').on(table.assignedVehicleId),
  ],
);

// 7. vehicle_assignments
export const vehicleAssignments = pgTable(
  'vehicle_assignments',
  {
    id: serial('id').primaryKey(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: integer('member_id').references(() => deliveryTeamMembers.id, {
      onDelete: 'set null',
    }),
    orderId: integer('order_id').references(() => deliveryOrders.id, {
      onDelete: 'set null',
    }),
    assignedByUserId: integer('assigned_by_user_id').references(() => users.id),
    assignmentSource: text('assignment_source').notNull().default('MANUAL'), // 'MANUAL' | 'AI_RECOMMENDED' | 'REOPTIMIZED'
    reason: text('reason'),
    predictedEnergyKwh: doublePrecision('predicted_energy_kwh'),
    expectedRemainingBatteryPct: doublePrecision('expected_remaining_battery_pct'),
    status: text('status').notNull().default('ACTIVE'), // 'ACTIVE' | 'COMPLETED' | 'SUPERSEDED'
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    unassignedAt: timestamp('unassigned_at'),
  },
  (table) => [
    index('va_vehicle_idx').on(table.vehicleId),
    index('va_order_idx').on(table.orderId),
  ],
);

// 8. charging_stations
export const chargingStations = pgTable(
  'charging_stations',
  {
    id: serial('id').primaryKey(),
    stationCode: text('station_code').notNull().unique(),
    name: text('name').notNull(),
    address: text('address').notNull(),
    fleetId: integer('fleet_id').references(() => fleets.id),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    totalSlots: integer('total_slots').notNull(),
    maxPowerKw: doublePrecision('max_power_kw').notNull(),
    chargerType: text('charger_type').notNull().default('DC_FAST'), // 'DC_FAST' | 'DC_STANDARD' | 'AC_LEVEL2'
    costPerKwh: doublePrecision('cost_per_kwh').default(0.32).notNull(),
    status: text('status').notNull().default('OPERATIONAL'), // 'OPERATIONAL' | 'DEGRADED' | 'OFFLINE'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('cs_status_idx').on(table.status)],
);

// 9. charging_slots
export const chargingSlots = pgTable(
  'charging_slots',
  {
    id: serial('id').primaryKey(),
    stationId: integer('station_id')
      .references(() => chargingStations.id, { onDelete: 'cascade' })
      .notNull(),
    slotNumber: text('slot_number').notNull(),
    powerKw: doublePrecision('power_kw').notNull(),
    connectorType: text('connector_type').notNull().default('CCS2'),
    status: text('status').notNull().default('AVAILABLE'), // 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE'
  },
  (table) => [
    uniqueIndex('slot_station_num_idx').on(table.stationId, table.slotNumber),
  ],
);

// 10. charging_schedules
export const chargingSchedules = pgTable(
  'charging_schedules',
  {
    id: serial('id').primaryKey(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    stationId: integer('station_id')
      .references(() => chargingStations.id, { onDelete: 'cascade' })
      .notNull(),
    slotId: integer('slot_id').references(() => chargingSlots.id, {
      onDelete: 'set null',
    }),
    startBatteryPct: doublePrecision('start_battery_pct').notNull(),
    targetBatteryPct: doublePrecision('target_battery_pct').notNull(),
    energyRequiredKwh: doublePrecision('energy_required_kwh').notNull(),
    estimatedDurationMin: integer('estimated_duration_min').notNull(),
    scheduledStart: timestamp('scheduled_start').notNull(),
    scheduledEnd: timestamp('scheduled_end').notNull(),
    priority: text('priority').notNull().default('MEDIUM'), // 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
    status: text('status').notNull().default('SCHEDULED'), // 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
    chargingEfficiency: doublePrecision('charging_efficiency').default(0.88).notNull(),
    source: text('source').notNull().default('AI_OPTIMIZER'), // 'AI_OPTIMIZER' | 'MANUAL'
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('ch_sched_vehicle_idx').on(table.vehicleId),
    index('ch_sched_station_idx').on(table.stationId),
  ],
);

// 11. route_predictions
export const routePredictions = pgTable(
  'route_predictions',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').references(() => deliveryOrders.id, {
      onDelete: 'set null',
    }),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    originLat: doublePrecision('origin_lat').notNull(),
    originLng: doublePrecision('origin_lng').notNull(),
    destinationLat: doublePrecision('destination_lat').notNull(),
    destinationLng: doublePrecision('destination_lng').notNull(),
    recommendedDistanceKm: doublePrecision('recommended_distance_km').notNull(),
    recommendedDurationMin: doublePrecision('recommended_duration_min').notNull(),
    recommendedEnergyKwh: doublePrecision('recommended_energy_kwh').notNull(),
    alternativeDistanceKm: doublePrecision('alternative_distance_km'),
    alternativeDurationMin: doublePrecision('alternative_duration_min'),
    alternativeEnergyKwh: doublePrecision('alternative_energy_kwh'),
    energySavedKwh: doublePrecision('energy_saved_kwh').default(0),
    routingSource: text('routing_source').notNull().default('OSRM'), // 'OSRM' | 'ESTIMATED_FALLBACK'
    geometryJson: jsonb('geometry_json'),
    alternativeGeometryJson: jsonb('alternative_geometry_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('rp_order_idx').on(table.orderId)],
);

// 12. energy_predictions
export const energyPredictions = pgTable(
  'energy_predictions',
  {
    id: serial('id').primaryKey(),
    vehicleId: integer('vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    orderId: integer('order_id').references(() => deliveryOrders.id, {
      onDelete: 'set null',
    }),
    modelName: text('model_name').notNull(),
    isSimulatedTraining: boolean('is_simulated_training').default(true).notNull(),
    inputsJson: jsonb('inputs_json').notNull(),
    predictedEnergyKwh: doublePrecision('predicted_energy_kwh').notNull(),
    batteryPctConsumed: doublePrecision('battery_pct_consumed').notNull(),
    expectedRemainingPct: doublePrecision('expected_remaining_pct').notNull(),
    estimatedRemainingRangeKm: doublePrecision('estimated_remaining_range_km').notNull(),
    maeKwh: doublePrecision('mae_kwh'),
    rmseKwh: doublePrecision('rmse_kwh'),
    r2Score: doublePrecision('r2_score'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('ep_vehicle_idx').on(table.vehicleId)],
);

// 13. ai_recommendations
export const aiRecommendations = pgTable(
  'ai_recommendations',
  {
    id: serial('id').primaryKey(),
    fleetId: integer('fleet_id').references(() => fleets.id),
    recommendationType: text('recommendation_type').notNull(), // 'VEHICLE_ALLOCATION' | 'ROUTE_OPTIMIZATION' | 'CHARGING_SCHEDULE' | 'REOPTIMIZATION'
    triggerEvent: text('trigger_event'),
    orderId: integer('order_id').references(() => deliveryOrders.id, {
      onDelete: 'set null',
    }),
    recommendedVehicleId: integer('recommended_vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    recommendedMemberId: integer('recommended_member_id').references(
      () => deliveryTeamMembers.id,
      { onDelete: 'set null' },
    ),
    summary: text('summary').notNull(),
    rationale: text('rationale').notNull(),
    detailsJson: jsonb('details_json'),
    status: text('status').notNull().default('PENDING_APPROVAL'), // 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'APPLIED'
    approvedByUserId: integer('approved_by_user_id').references(() => users.id),
    approvedAt: timestamp('approved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('ai_rec_fleet_idx').on(table.fleetId),
    index('ai_rec_status_idx').on(table.status),
  ],
);

// 14. notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    category: text('category').notNull().default('INFO'), // 'ASSIGNMENT' | 'LOW_BATTERY' | 'ROUTE_UPDATE' | 'CHARGING' | 'DELAY' | 'REOPTIMIZATION' | 'SYSTEM'
    severity: text('severity').notNull().default('INFO'), // 'INFO' | 'WARNING' | 'CRITICAL'
    relatedOrderId: integer('related_order_id').references(() => deliveryOrders.id, {
      onDelete: 'set null',
    }),
    isRead: boolean('is_read').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notif_user_idx').on(table.userId),
    index('notif_read_idx').on(table.isRead),
  ],
);

// 15. delivery_status_history
export const deliveryStatusHistory = pgTable(
  'delivery_status_history',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => deliveryOrders.id, { onDelete: 'cascade' })
      .notNull(),
    previousStatus: text('previous_status'),
    newStatus: text('new_status').notNull(),
    changedByUserId: integer('changed_by_user_id').references(() => users.id),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('dsh_order_idx').on(table.orderId)],
);

// 16. vehicle_maintenance
export const vehicleMaintenance = pgTable(
  'vehicle_maintenance',
  {
    id: serial('id').primaryKey(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'cascade' })
      .notNull(),
    reportedByUserId: integer('reported_by_user_id').references(() => users.id),
    issueType: text('issue_type').notNull(), // 'BATTERY' | 'TIRES' | 'BRAKES' | 'TELEMATICS' | 'BODY' | 'SCHEDULED_SERVICE'
    description: text('description').notNull(),
    severity: text('severity').notNull().default('MEDIUM'), // 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
    status: text('status').notNull().default('OPEN'), // 'OPEN' | 'IN_SERVICE' | 'RESOLVED'
    serviceDate: timestamp('service_date'),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('vm_vehicle_idx').on(table.vehicleId)],
);

// 17. audit_logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorEmail: text('actor_email'),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadataJson: jsonb('metadata_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_actor_idx').on(table.actorUserId),
    index('audit_created_idx').on(table.createdAt),
  ],
);

// Relations
export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
}));

export const fleetsRelations = relations(fleets, ({ many }) => ({
  users: many(users),
  vehicles: many(vehicles),
  deliveryOrders: many(deliveryOrders),
  teamMembers: many(deliveryTeamMembers),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  fleet: one(fleets, { fields: [users.fleetId], references: [fleets.id] }),
  teamProfile: one(deliveryTeamMembers, {
    fields: [users.id],
    references: [deliveryTeamMembers.userId],
  }),
  notifications: many(notifications),
}));

export const vehiclesRelations = relations(vehicles, ({ one, many }) => ({
  fleet: one(fleets, { fields: [vehicles.fleetId], references: [fleets.id] }),
  assignments: many(vehicleAssignments),
  maintenanceLogs: many(vehicleMaintenance),
  chargingSchedules: many(chargingSchedules),
}));

export const chargingStationsRelations = relations(chargingStations, ({ many }) => ({
  slots: many(chargingSlots),
  schedules: many(chargingSchedules),
}));

export const chargingSlotsRelations = relations(chargingSlots, ({ one }) => ({
  station: one(chargingStations, {
    fields: [chargingSlots.stationId],
    references: [chargingStations.id],
  }),
}));
