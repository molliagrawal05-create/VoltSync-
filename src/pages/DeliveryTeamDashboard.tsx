import { useState, useEffect, useCallback } from 'react';
import {
  Home,
  Package,
  Map as MapIcon,
  BatteryCharging,
  History,
  Bell,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { FleetMap } from '../components/FleetMap.tsx';
import type { DeliveryOrder, RouteOptimizationResponse } from '../types.ts';

interface DriverOverview {
  assigned: number;
  completed: number;
  pending: number;
  active: number;
  vehicle: {
    id: number;
    vehicleCode: string;
    registrationNumber: string;
    model: string;
    batteryCapacityKwh: number;
    currentBatteryPct: number;
    estimatedRangeKm: number;
    maintenanceCondition: string;
    status: string;
  } | null;
  nearestStation: {
    id: number;
    name: string;
    address: string;
    distanceKm: number;
    maxPowerKw: number;
    availableSlots: number;
    lat: number;
    lng: number;
  } | null;
}

export function DeliveryTeamDashboard() {
  const { user, apiFetch, notifications, unreadCount, markNotificationRead, logout, lastEvent } =
    useAuth();
  const [tab, setTab] = useState<'overview' | 'deliveries' | 'route' | 'vehicle' | 'history' | 'alerts'>('overview');
  const [overview, setOverview] = useState<DriverOverview | null>(null);
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [routeData, setRouteData] = useState<RouteOptimizationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Issue reporting state
  const [issueOrderId, setIssueOrderId] = useState<number | null>(null);
  const [issueNote, setIssueNote] = useState('');
  const [vehIssueType, setVehIssueType] = useState<'BATTERY' | 'TIRES' | 'BRAKES' | 'TELEMATICS' | 'BODY' | 'SCHEDULED_SERVICE'>('TIRES');
  const [vehIssueDesc, setVehIssueDesc] = useState('');

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [ov, or] = await Promise.all([
        apiFetch<{ analytics: DriverOverview }>('/api/analytics/delivery'),
        apiFetch<{ deliveries: DeliveryOrder[] }>('/api/deliveries'),
      ]);
      setOverview(ov.analytics);
      setOrders(or.deliveries);
      const active = or.deliveries.find((d) => ['IN_PROGRESS', 'ACCEPTED', 'ASSIGNED'].includes(d.status)) ?? or.deliveries[0];
      if (active && !selectedOrderId) {
        setSelectedOrderId(active.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load driver dashboard');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, selectedOrderId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (lastEvent && ['delivery:updated', 'vehicle:updated'].includes(lastEvent.type)) {
      loadData();
    }
  }, [lastEvent, loadData]);

  const loadRoute = useCallback(
    async (orderId: number) => {
      try {
        const res = await apiFetch<{ route: RouteOptimizationResponse }>('/api/ai/optimize-route', {
          method: 'POST',
          body: JSON.stringify({ orderId, trafficCondition: 'MODERATE' }),
        });
        setRouteData(res.route);
      } catch {
        setRouteData(null);
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    if (tab === 'route' && selectedOrderId) {
      loadRoute(selectedOrderId);
    }
  }, [tab, selectedOrderId, loadRoute]);

  const showNotice = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  const transitionStatus = async (orderId: number, status: string, notes?: string) => {
    try {
      await apiFetch(`/api/deliveries/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, notes }),
      });
      setIssueOrderId(null);
      setIssueNote('');
      showNotice(`Delivery updated to ${status.replace('_', ' ')}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const submitVehicleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview?.vehicle) return;
    try {
      await apiFetch('/api/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: overview.vehicle.id,
          issueType: vehIssueType,
          description: vehIssueDesc,
          severity: 'HIGH',
        }),
      });
      setVehIssueDesc('');
      showNotice('Vehicle problem reported to your Fleet Manager.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to report issue');
    }
  };

  const activeOrders = orders.filter((o) => o.status !== 'COMPLETED');
  const completedOrders = orders.filter((o) => o.status === 'COMPLETED');
  const activeRouteOrder = orders.find((o) => o.id === selectedOrderId) ?? activeOrders[0] ?? orders[0];

  const navItems = [
    { id: 'overview', label: 'Home', icon: Home },
    { id: 'deliveries', label: 'Deliveries', icon: Package },
    { id: 'route', label: 'Route', icon: MapIcon },
    { id: 'vehicle', label: 'Vehicle', icon: BatteryCharging },
    { id: 'history', label: 'History', icon: History },
    { id: 'alerts', label: 'Alerts', icon: Bell },
  ] as const;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] pb-20 lg:pb-0">
      {/* Compact Sticky Mobile & Desktop Top Bar (<=56px) */}
      <header className="sticky top-0 z-30 h-14 bg-[#102A43] text-white px-4 lg:px-8 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Zap className="w-5 h-5 text-[#10B981]" />
          <span className="font-display font-semibold text-base whitespace-nowrap">VoltSync</span>
        </div>

        {/* Desktop Nav Links */}
        <nav className="hidden lg:flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  tab === item.id ? 'bg-[#2563EB] text-white' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
                {item.id === 'alerts' && unreadCount > 0 && ` (${unreadCount})`}
              </button>
            );
          })}
        </nav>

        <button
          onClick={logout}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-white px-2 py-1.5"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </header>

      <main className="max-w-6xl mx-auto p-4 lg:p-8 space-y-5">
        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
        )}
        {toast && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{toast}</div>
        )}

        {loading && !overview ? (
          <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
        ) : (
          <>
            {/* OVERVIEW */}
            {tab === 'overview' && overview && (
              <div className="space-y-5">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#102A43]">
                    Welcome, {user?.fullName?.split(' ')[0]}
                  </h1>
                  <p className="text-sm text-slate-500 mt-0.5">
                    Personal EV delivery schedule and live battery status
                  </p>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">Assigned</div>
                    <div className="font-mono text-2xl font-semibold text-[#102A43] tabular-nums mt-1">{overview.assigned}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">Active Now</div>
                    <div className="font-mono text-2xl font-semibold text-[#2563EB] tabular-nums mt-1">{overview.active}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">Pending</div>
                    <div className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1">{overview.pending}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="text-xs text-slate-500">Completed</div>
                    <div className="font-mono text-2xl font-semibold text-[#059669] tabular-nums mt-1">{overview.completed}</div>
                  </div>
                </div>

                <div className="grid lg:grid-cols-2 gap-4">
                  {overview.vehicle && (
                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-xs text-slate-500">Assigned EV</div>
                          <div className="font-display text-lg font-semibold text-[#102A43]">
                            {overview.vehicle.vehicleCode} · {overview.vehicle.model}
                          </div>
                          <div className="text-xs font-mono text-slate-500">{overview.vehicle.registrationNumber}</div>
                        </div>
                        <div className={`font-mono text-2xl font-bold tabular-nums ${overview.vehicle.currentBatteryPct < 30 ? 'text-red-700' : 'text-[#059669]'}`}>
                          {overview.vehicle.currentBatteryPct}%
                        </div>
                      </div>
                      <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${overview.vehicle.currentBatteryPct < 30 ? 'bg-red-600' : 'bg-[#10B981]'}`}
                          style={{ width: `${Math.min(100, Math.max(0, overview.vehicle.currentBatteryPct))}%` }}
                        />
                      </div>
                      <div className="text-xs text-slate-600 tabular-nums">
                        Est. range {overview.vehicle.estimatedRangeKm} km · {overview.vehicle.batteryCapacityKwh} kWh pack · Condition: {overview.vehicle.maintenanceCondition}
                      </div>
                    </div>
                  )}

                  {overview.nearestStation && (
                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                      <div className="text-xs text-slate-500">Recommended Charging Hub</div>
                      <div className="font-display text-lg font-semibold text-[#102A43]">{overview.nearestStation.name}</div>
                      <div className="text-xs text-slate-600">{overview.nearestStation.address}</div>
                      <div className="text-xs font-mono text-slate-700 pt-1 tabular-nums">
                        {overview.nearestStation.distanceKm} km away · {overview.nearestStation.maxPowerKw} kW · {overview.nearestStation.availableSlots} slot(s) free
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* MY DELIVERIES */}
            {tab === 'deliveries' && (
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold text-[#102A43]">My Assigned Deliveries</h2>
                {activeOrders.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                    No active deliveries assigned to your account right now.
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {activeOrders.map((o) => (
                      <div key={o.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-sm font-semibold text-[#102A43]">{o.orderCode}</div>
                            <div className="font-display text-lg font-semibold text-[#102A43]">{o.customerName}</div>
                          </div>
                          <span className="text-xs font-semibold text-[#2563EB]">{o.status.replace('_', ' ')}</span>
                        </div>
                        <div className="text-sm text-slate-700">
                          <div>{o.deliveryAddress}</div>
                          <div className="text-xs text-slate-500 mt-1">
                            {o.packageDetails} · {o.packageWeightKg} kg · Priority: {o.priority}
                          </div>
                        </div>
                        <div className="text-xs font-mono text-slate-500 tabular-nums">
                          Est. {o.estimatedDistanceKm ?? 0} km · {o.estimatedDurationMin ?? 0} min · {o.estimatedEnergyKwh ?? 0} kWh
                        </div>
                        <div className="flex flex-wrap gap-2 pt-2">
                          {o.status === 'ASSIGNED' && (
                            <button
                              onClick={() => transitionStatus(o.id, 'ACCEPTED')}
                              className="min-h-[44px] px-4 bg-[#2563EB] text-white text-xs font-semibold rounded-lg"
                            >
                              Accept Delivery
                            </button>
                          )}
                          {(o.status === 'ASSIGNED' || o.status === 'ACCEPTED') && (
                            <button
                              onClick={() => transitionStatus(o.id, 'IN_PROGRESS')}
                              className="min-h-[44px] px-4 bg-[#102A43] text-white text-xs font-semibold rounded-lg"
                            >
                              Start Delivery
                            </button>
                          )}
                          {o.status === 'IN_PROGRESS' && (
                            <button
                              onClick={() => transitionStatus(o.id, 'COMPLETED')}
                              className="min-h-[44px] px-4 bg-[#10B981] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              Mark as Completed
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setSelectedOrderId(o.id);
                              setTab('route');
                            }}
                            className="min-h-[44px] px-3 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg"
                          >
                            View Route
                          </button>
                          <button
                            onClick={() => setIssueOrderId(o.id)}
                            className="min-h-[44px] px-3 border border-red-200 text-red-700 text-xs font-medium rounded-lg inline-flex items-center gap-1"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Report Issue
                          </button>
                        </div>

                        {issueOrderId === o.id && (
                          <div className="pt-3 border-t border-slate-100 space-y-2">
                            <textarea
                              value={issueNote}
                              onChange={(e) => setIssueNote(e.target.value)}
                              placeholder="Describe delay or delivery issue..."
                              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                              rows={2}
                            />
                            <div className="flex gap-2">
                              <button
                                onClick={() => transitionStatus(o.id, 'ISSUE_REPORTED', issueNote)}
                                className="px-3 py-2 bg-red-600 text-white text-xs font-semibold rounded-lg"
                              >
                                Submit Issue
                              </button>
                              <button
                                onClick={() => setIssueOrderId(null)}
                                className="px-3 py-2 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* OPTIMIZED ROUTE */}
            {tab === 'route' && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#102A43]">Optimized Delivery Route</h2>
                    {activeRouteOrder && (
                      <p className="text-xs text-slate-500">
                        {activeRouteOrder.orderCode}: {activeRouteOrder.pickupAddress} → {activeRouteOrder.deliveryAddress}
                      </p>
                    )}
                  </div>
                  {orders.length > 0 && (
                    <select
                      value={selectedOrderId ?? ''}
                      onChange={(e) => setSelectedOrderId(Number(e.target.value))}
                      className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                    >
                      {orders.map((o) => (
                        <option key={o.id} value={o.id}>{o.orderCode} · {o.customerName}</option>
                      ))}
                    </select>
                  )}
                </div>

                {activeRouteOrder && (
                  <FleetMap
                    heightClass="h-80"
                    markers={[
                      {
                        id: 'pickup',
                        lat: activeRouteOrder.pickupLat,
                        lng: activeRouteOrder.pickupLng,
                        title: 'Pickup',
                        subtitle: activeRouteOrder.pickupAddress,
                        kind: 'pickup',
                      },
                      {
                        id: 'drop',
                        lat: activeRouteOrder.deliveryLat,
                        lng: activeRouteOrder.deliveryLng,
                        title: activeRouteOrder.customerName,
                        subtitle: activeRouteOrder.deliveryAddress,
                        kind: 'destination',
                      },
                    ]}
                    routes={
                      routeData
                        ? [
                            ...(routeData.alternative
                              ? [{ coordinates: routeData.alternative.coordinates, color: '#64748B', dashed: true }]
                              : []),
                            { coordinates: routeData.recommended.coordinates, color: '#2563EB' },
                          ]
                        : []
                    }
                  />
                )}

                {routeData && (
                  <div className="grid grid-cols-3 gap-3 text-center bg-[#F8FAFC] p-3 rounded-lg border border-slate-200">
                    <div>
                      <div className="text-[11px] text-slate-500">Distance</div>
                      <div className="font-mono text-sm font-semibold tabular-nums">{routeData.recommended.distanceKm} km</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Travel Time</div>
                      <div className="font-mono text-sm font-semibold tabular-nums">{routeData.recommended.durationMin} min</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Battery Use</div>
                      <div className="font-mono text-sm font-semibold text-[#059669] tabular-nums">{routeData.recommended.energyKwh} kWh</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* MY VEHICLE */}
            {tab === 'vehicle' && overview && (
              <div className="grid lg:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h2 className="font-display text-lg font-semibold text-[#102A43]">Assigned Vehicle</h2>
                  {!overview.vehicle ? (
                    <p className="text-sm text-slate-500">No vehicle assigned yet.</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <div className="text-xs text-slate-500">Registration</div>
                          <div className="font-mono font-semibold">{overview.vehicle.registrationNumber}</div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Model</div>
                          <div className="font-medium">{overview.vehicle.model}</div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Battery Level</div>
                          <div className="font-mono font-semibold tabular-nums">{overview.vehicle.currentBatteryPct}%</div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Estimated Range</div>
                          <div className="font-mono font-semibold tabular-nums">{overview.vehicle.estimatedRangeKm} km</div>
                        </div>
                      </div>

                      <form onSubmit={submitVehicleIssue} className="pt-4 border-t border-slate-100 space-y-3">
                        <div className="text-sm font-semibold text-[#102A43]">Report Vehicle Problem</div>
                        <select
                          value={vehIssueType}
                          onChange={(e) => setVehIssueType(e.target.value as typeof vehIssueType)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                        >
                          <option value="BATTERY">Battery / Charging</option>
                          <option value="TIRES">Tires / Pressure</option>
                          <option value="BRAKES">Brakes</option>
                          <option value="TELEMATICS">GPS / Telematics</option>
                          <option value="BODY">Body / Cargo Door</option>
                        </select>
                        <textarea
                          required
                          value={vehIssueDesc}
                          onChange={(e) => setVehIssueDesc(e.target.value)}
                          placeholder="Describe the vehicle problem for your fleet manager..."
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                          rows={3}
                        />
                        <button
                          type="submit"
                          className="w-full min-h-[44px] bg-[#102A43] text-white text-sm font-semibold rounded-lg"
                        >
                          Submit Vehicle Report
                        </button>
                      </form>
                    </>
                  )}
                </div>

                {overview.nearestStation && (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="font-display text-lg font-semibold text-[#102A43]">Charging Recommendation</h2>
                    <div className="text-base font-semibold text-[#102A43]">{overview.nearestStation.name}</div>
                    <div className="text-sm text-slate-600">{overview.nearestStation.address}</div>
                    <div className="text-xs font-mono text-slate-700 tabular-nums">
                      Distance: {overview.nearestStation.distanceKm} km · Power: {overview.nearestStation.maxPowerKw} kW · Free Slots: {overview.nearestStation.availableSlots}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* HISTORY */}
            {tab === 'history' && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#102A43]">Delivery History ({completedOrders.length})</h2>
                {completedOrders.length === 0 ? (
                  <p className="text-sm text-slate-500">No completed deliveries recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {completedOrders.map((o) => (
                      <div key={o.id} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="font-medium text-sm text-[#102A43]">{o.orderCode} · {o.customerName}</div>
                          <div className="text-xs text-slate-500">{o.deliveryAddress}</div>
                        </div>
                        <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
                          <div>{o.actualEnergyKwh ?? o.estimatedEnergyKwh ?? 0} kWh</div>
                          <div>{o.completedAt ? new Date(o.completedAt).toLocaleDateString() : 'Completed'}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* NOTIFICATIONS */}
            {tab === 'alerts' && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                <h2 className="font-display text-lg font-semibold text-[#102A43] mb-2">Notifications</h2>
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-500">You are all caught up.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      onClick={() => markNotificationRead(n.id)}
                      className={`w-full text-left p-3.5 rounded-lg border border-slate-200 ${n.isRead ? 'opacity-70' : 'bg-blue-50/40'}`}
                    >
                      <div className="text-sm font-semibold text-[#102A43]">{n.title}</div>
                      <div className="text-xs text-slate-600 mt-1">{n.message}</div>
                      <div className="text-[11px] text-slate-400 font-mono mt-1">{new Date(n.createdAt).toLocaleString()}</div>
                    </button>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Fixed Mobile Bottom Tab Bar (Thumb-Zone Navigation, h-16 <= 15% cap) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-6 items-center">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center min-h-[44px] ${
                active ? 'text-[#2563EB]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium mt-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
