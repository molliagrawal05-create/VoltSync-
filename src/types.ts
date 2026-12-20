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

export interface Fleet {
  id: number;
  code: string;
  name: string;
  region: string;
  depotAddress: string;
  depotLat: number;
  depotLng: number;
}

export interface Vehicle {
  id: number;
  vehicleCode: string;
  registrationNumber: string;
  model: string;
  fleetId: number;
  fleetName?: string;
  batteryCapacityKwh: number;
  currentBatteryPct: number;
  maxPayloadKg: number;
  energyEfficiencyKwhPerKm: number;
  currentLocationName: string;
  currentLat: number;
  currentLng: number;
  status: 'AVAILABLE' | 'DELIVERING' | 'CHARGING' | 'MAINTENANCE' | 'OFFLINE';
  maintenanceCondition: 'GOOD' | 'DUE_SOON' | 'SERVICE_REQUIRED';
  odometerKm: number;
  batteryHealthPct: number;
  dataSource: string;
  assignedMemberId?: number | null;
  assignedMemberName?: string | null;
}

export interface DeliveryOrder {
  id: number;
  orderCode: string;
  fleetId: number;
  fleetName?: string;
  customerName: string;
  customerPhone?: string | null;
  packageDetails: string;
  packageWeightKg: number;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  deliveryAddress: string;
  deliveryLat: number;
  deliveryLng: number;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  deadline: string;
  status:
    | 'PENDING'
    | 'ASSIGNED'
    | 'ACCEPTED'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'DELAYED'
    | 'ISSUE_REPORTED';
  assignedVehicleId: number | null;
  vehicleCode?: string | null;
  vehicleModel?: string | null;
  vehicleBatteryPct?: number | null;
  assignedMemberId: number | null;
  assignedMemberName?: string | null;
  estimatedDistanceKm: number | null;
  estimatedDurationMin: number | null;
  estimatedEnergyKwh: number | null;
  actualEnergyKwh: number | null;
  issueNotes: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ChargingStation {
  id: number;
  stationCode: string;
  name: string;
  address: string;
  fleetId: number | null;
  lat: number;
  lng: number;
  totalSlots: number;
  maxPowerKw: number;
  chargerType: 'DC_FAST' | 'DC_STANDARD' | 'AC_LEVEL2';
  costPerKwh: number;
  status: 'OPERATIONAL' | 'DEGRADED' | 'OFFLINE';
  availableSlots?: number;
  occupiedSlots?: number;
  utilizationPct?: number;
  upcomingCount?: number;
  slots?: Array<{
    id: number;
    slotNumber: string;
    powerKw: number;
    connectorType: string;
    status: string;
  }>;
}

export interface ChargingSchedule {
  id: number;
  vehicleId: number;
  vehicleCode: string;
  vehicleModel: string;
  stationId: number;
  stationName: string;
  slotNumber: string | null;
  powerKw: number | null;
  startBatteryPct: number;
  targetBatteryPct: number;
  energyRequiredKwh: number;
  estimatedDurationMin: number;
  scheduledStart: string;
  scheduledEnd: string;
  priority: string;
  status: string;
  chargingEfficiency: number;
  source: string;
  notes: string | null;
}

export interface TeamMember {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  fleetId: number;
  fleetName: string;
  employeeCode: string;
  licenseNumber: string;
  assignedVehicleId: number | null;
  vehicleCode: string | null;
  vehicleModel: string | null;
  vehicleBatteryPct: number | null;
  availabilityStatus: string;
  completedCount: number;
  rating: number;
  pendingOrders: number;
  completedOrders: number;
  reportedIssues: number;
  currentOrderCode: string | null;
  currentOrderStatus: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  relatedOrderId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface AiRecommendation {
  id: number;
  fleetId: number | null;
  recommendationType: string;
  triggerEvent: string | null;
  orderId: number | null;
  orderCode: string | null;
  recommendedVehicleId: number | null;
  recommendedVehicleCode: string | null;
  recommendedMemberId: number | null;
  recommendedMemberName: string | null;
  summary: string;
  rationale: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'APPLIED';
  createdAt: string;
}

export interface AnalyticsSummary {
  totalVehicles: number;
  availableVehicles: number;
  deliveringVehicles: number;
  chargingVehicles: number;
  lowBatteryVehicles: number;
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  inProgressOrders: number;
  delayedOrders: number;
  totalEnergyKwh: number;
  totalDistanceKm: number;
  avgEnergyPerKm: number;
  avgBatteryPct: number;
  stationCount: number;
  stationUtilizationPct: number;
  totalChargingKwh: number;
  estimatedEnergySavingsKwh: number;
  completionRatePct: number;
  vehicleBreakdown: Array<{
    vehicleCode: string;
    model: string;
    batteryPct: number;
    efficiency: number;
    status: string;
  }>;
  statusDistribution: Array<{ status: string; count: number }>;
}

export interface ManagedUser {
  id: number;
  email: string;
  fullName: string;
  role: AppRole;
  fleetId: number | null;
  fleetName: string | null;
  phone: string | null;
  isActive: boolean;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadataJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface MaintenanceRecord {
  id: number;
  vehicleId: number;
  vehicleCode: string;
  vehicleModel: string;
  reportedBy: string | null;
  issueType: string;
  description: string;
  severity: string;
  status: string;
  createdAt: string;
}

export interface RouteOptimizationResponse {
  routingSource: 'OSRM' | 'ESTIMATED_FALLBACK';
  recommended: {
    label: string;
    distanceKm: number;
    durationMin: number;
    energyKwh: number;
    batteryPctConsumed: number;
    score: number;
    coordinates: Array<[number, number]>;
  };
  alternative: {
    label: string;
    distanceKm: number;
    durationMin: number;
    energyKwh: number;
    batteryPctConsumed: number;
    score: number;
    coordinates: Array<[number, number]>;
  } | null;
  energySavedKwh: number;
  rationale: string;
}
