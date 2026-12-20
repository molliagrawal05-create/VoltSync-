import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Package,
  Users,
  BatteryCharging,
  Cpu,
  Plus,
  Download,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { AppShell } from '../components/AppShell.tsx';
import { FleetMap } from '../components/FleetMap.tsx';
import { AiIntelligencePanel } from '../components/AiIntelligencePanel.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AnalyticsSummary,
  Vehicle,
  DeliveryOrder,
  TeamMember,
  ChargingStation,
  ChargingSchedule,
  AiRecommendation,
} from '../types.ts';

export function FleetManagerDashboard() {
  const { apiFetch, user, token, lastEvent } = useAuth();
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [stations, setStations] = useState<ChargingStation[]>([]);
  const [schedules, setSchedules] = useState<ChargingSchedule[]>([]);
  const [recommendations, setRecommendations] = useState<AiRecommendation[]>([]);

  const [showOrderModal, setShowOrderModal] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);

  const [newOrder, setNewOrder] = useState({
    customerName: '',
    packageDetails: '',
    packageWeightKg: 250,
    pickupAddress: 'Fleet Depot',
    pickupLat: 1.3073,
    pickupLng: 103.8618,
    deliveryAddress: 'Marina Bay Tower',
    deliveryLat: 1.2815,
    deliveryLng: 103.8542,
    priority: 'HIGH' as 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT',
    deadline: new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 16),
  });

  const [newMember, setNewMember] = useState({
    fullName: '',
    email: '',
    password: '',
    phone: '',
    licenseNumber: '',
  });

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [an, vh, or, tm, st, sc, rc] = await Promise.all([
        apiFetch<{ analytics: AnalyticsSummary }>('/api/analytics/manager'),
        apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles'),
        apiFetch<{ deliveries: DeliveryOrder[] }>('/api/deliveries'),
        apiFetch<{ team: TeamMember[] }>('/api/team'),
        apiFetch<{ stations: ChargingStation[] }>('/api/charging/stations'),
        apiFetch<{ schedules: ChargingSchedule[] }>('/api/charging/schedules'),
        apiFetch<{ recommendations: AiRecommendation[] }>('/api/ai/recommendations'),
      ]);
      setAnalytics(an.analytics);
      setVehicles(vh.vehicles);
      setOrders(or.deliveries);
      setTeam(tm.team);
      setStations(st.stations);
      setSchedules(sc.schedules);
      setRecommendations(rc.recommendations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load fleet workspace');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (lastEvent && ['delivery:updated', 'vehicle:updated', 'charging:updated', 'reoptimization:created'].includes(lastEvent.type)) {
      loadData();
    }
  }, [lastEvent, loadData]);

  const showNotice = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/deliveries', {
        method: 'POST',
        body: JSON.stringify({
          ...newOrder,
          deadline: new Date(newOrder.deadline).toISOString(),
        }),
      });
      setShowOrderModal(false);
      setNewOrder((p) => ({ ...p, customerName: '', packageDetails: '' }));
      showNotice('Delivery order created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create delivery');
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          ...newMember,
          role: 'DELIVERY_MEMBER',
          fleetId: user?.fleetId,
        }),
      });
      setShowInviteModal(false);
      setNewMember({ fullName: '', email: '', password: '', phone: '', licenseNumber: '' });
      showNotice('Delivery team member added to your fleet.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite member');
    }
  };

  const assignOrder = async (orderId: number, vehicleId: number, memberId: number | null) => {
    try {
      await apiFetch(`/api/deliveries/${orderId}`, {
        method: 'PUT',
        body: JSON.stringify({ assignedVehicleId: vehicleId, assignedMemberId: memberId }),
      });
      showNotice('Assignment saved and driver notified.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed');
    }
  };

  const downloadCsv = async () => {
    const res = await fetch('/api/reports/csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voltsync-fleet-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const navItems = [
    { id: 'overview', label: 'Fleet Overview', icon: LayoutDashboard },
    { id: 'deliveries', label: 'Deliveries', icon: Package },
    { id: 'team', label: 'Delivery Team', icon: Users },
    { id: 'charging', label: 'Charging Schedule', icon: BatteryCharging },
    { id: 'ai', label: 'AI Assignment', icon: Cpu },
  ];

  const titles: Record<string, string> = {
    overview: 'Fleet Operations Overview',
    deliveries: 'Delivery Order Management',
    team: 'Delivery Team Monitoring',
    charging: 'Fleet Charging Schedules',
    ai: 'AI Assignment & Re-Optimization',
  };

  const pendingRecs = recommendations.filter((r) => r.status === 'PENDING_APPROVAL').length;

  return (
    <AppShell
      roleLabel="Fleet Manager"
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
      pageTitle={titles[tab]}
      headerAction={
        <div className="flex items-center gap-2">
          <button
            onClick={downloadCsv}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            onClick={() => setTab('ai')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#2563EB] text-white text-xs font-semibold rounded-lg hover:bg-[#1d4ed8] whitespace-nowrap"
          >
            Generate AI Assignment{pendingRecs > 0 ? ` (${pendingRecs})` : ''}
          </button>
        </div>
      }
    >
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {toast && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{toast}</div>
      )}

      {loading && !analytics ? (
        <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <>
          {tab === 'overview' && analytics && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Assigned Vehicles</div>
                  <div className="font-mono text-2xl font-semibold text-[#102A43] tabular-nums mt-1">
                    {analytics.totalVehicles}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.availableVehicles} ready · {analytics.lowBatteryVehicles} low SoC
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Active Deliveries</div>
                  <div className="font-mono text-2xl font-semibold text-[#2563EB] tabular-nums mt-1">
                    {analytics.inProgressOrders + analytics.pendingOrders}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.delayedOrders} delayed or issues
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Completion Rate</div>
                  <div className="font-mono text-2xl font-semibold text-[#059669] tabular-nums mt-1">
                    {analytics.completionRatePct}%
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.completedOrders} of {analytics.totalOrders} orders
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Team Members</div>
                  <div className="font-mono text-2xl font-semibold text-[#102A43] tabular-nums mt-1">
                    {team.length}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {pendingRecs} AI proposal(s) awaiting review
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                    Vehicle Battery Levels (%)
                  </h2>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.vehicleBreakdown}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="vehicleCode" tick={{ fontSize: 11 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="batteryPct" fill="#10B981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                    Assigned Fleet Positions
                  </h2>
                  <FleetMap
                    heightClass="h-64"
                    markers={[
                      ...vehicles.map((v) => ({
                        id: `v-${v.id}`,
                        lat: v.currentLat,
                        lng: v.currentLng,
                        title: `${v.vehicleCode} · ${v.model}`,
                        subtitle: `${v.currentBatteryPct}% SoC · ${v.status}`,
                        kind: (v.currentBatteryPct < 30 ? 'low-battery' : 'vehicle') as 'low-battery' | 'vehicle',
                      })),
                      ...stations.map((s) => ({
                        id: `s-${s.id}`,
                        lat: s.lat,
                        lng: s.lng,
                        title: s.name,
                        subtitle: `${s.availableSlots}/${s.totalSlots} slots free`,
                        kind: 'station' as const,
                      })),
                    ]}
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'deliveries' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="font-display text-base font-semibold text-[#102A43]">Fleet Orders ({orders.length})</h2>
                <button
                  onClick={() => setShowOrderModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102A43] text-white text-sm font-medium rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  Create Order
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2.5 pr-4">Order</th>
                      <th className="py-2.5 pr-4">Customer / Dropoff</th>
                      <th className="py-2.5 pr-4 text-right">Weight</th>
                      <th className="py-2.5 pr-4">Priority</th>
                      <th className="py-2.5 pr-4">Vehicle</th>
                      <th className="py-2.5 pr-4">Driver</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-3 pr-4 font-mono font-semibold text-[#102A43]">{o.orderCode}</td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-slate-900">{o.customerName}</div>
                          <div className="text-xs text-slate-500">{o.deliveryAddress}</div>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{o.packageWeightKg} kg</td>
                        <td className={`py-3 pr-4 text-xs font-semibold ${o.priority === 'URGENT' ? 'text-red-700' : o.priority === 'HIGH' ? 'text-amber-700' : 'text-slate-600'}`}>
                          {o.priority}
                        </td>
                        <td className="py-3 pr-4">
                          <select
                            value={o.assignedVehicleId ?? ''}
                            onChange={(e) => {
                              const vid = Number(e.target.value);
                              if (vid) assignOrder(o.id, vid, o.assignedMemberId);
                            }}
                            disabled={o.status === 'COMPLETED'}
                            className="px-2 py-1 border border-slate-300 rounded text-xs bg-white font-mono"
                          >
                            <option value="">Unassigned</option>
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.vehicleCode} ({v.currentBatteryPct}%)
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-600">{o.assignedMemberName ?? '—'}</td>
                        <td className="py-3 text-xs font-medium text-slate-700">{o.status.replace('_', ' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {showOrderModal && (
                <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
                  <form onSubmit={handleCreateOrder} className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-6 space-y-3">
                    <h3 className="font-display text-lg font-semibold text-[#102A43]">New Delivery Order</h3>
                    <input required placeholder="Customer Name" value={newOrder.customerName} onChange={(e) => setNewOrder({ ...newOrder, customerName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required placeholder="Package Details" value={newOrder.packageDetails} onChange={(e) => setNewOrder({ ...newOrder, packageDetails: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="grid grid-cols-2 gap-3">
                      <input type="number" required placeholder="Weight (kg)" value={newOrder.packageWeightKg} onChange={(e) => setNewOrder({ ...newOrder, packageWeightKg: Number(e.target.value) })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                      <select value={newOrder.priority} onChange={(e) => setNewOrder({ ...newOrder, priority: e.target.value as typeof newOrder.priority })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
                        <option value="LOW">Low</option>
                        <option value="MEDIUM">Medium</option>
                        <option value="HIGH">High</option>
                        <option value="URGENT">Urgent</option>
                      </select>
                    </div>
                    <input required placeholder="Pickup Address" value={newOrder.pickupAddress} onChange={(e) => setNewOrder({ ...newOrder, pickupAddress: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required placeholder="Delivery Address" value={newOrder.deliveryAddress} onChange={(e) => setNewOrder({ ...newOrder, deliveryAddress: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input type="datetime-local" required value={newOrder.deadline} onChange={(e) => setNewOrder({ ...newOrder, deadline: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" onClick={() => setShowOrderModal(false)} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
                      <button type="submit" className="px-4 py-2 bg-[#2563EB] text-white text-sm font-semibold rounded-lg">Create Order</button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {tab === 'team' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="font-display text-base font-semibold text-[#102A43]">Assigned Delivery Team ({team.length})</h2>
                <button
                  onClick={() => setShowInviteModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102A43] text-white text-sm font-medium rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  Add Team Member
                </button>
              </div>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {team.map((m) => (
                  <div key={m.id} className="p-4 rounded-lg border border-slate-200 bg-[#F8FAFC] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#102A43]">{m.fullName}</div>
                        <div className="text-xs text-slate-500 font-mono">{m.employeeCode} · {m.licenseNumber}</div>
                      </div>
                      <span className="text-xs font-medium text-slate-600">{m.availabilityStatus}</span>
                    </div>
                    <div className="text-xs text-slate-700 pt-1">
                      Vehicle: <span className="font-mono font-medium">{m.vehicleCode ?? 'Unassigned'}</span>
                      {m.vehicleBatteryPct != null && (
                        <span className={m.vehicleBatteryPct < 30 ? 'text-red-700 font-semibold ml-1' : 'text-emerald-700 ml-1'}>
                          ({m.vehicleBatteryPct}%)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      Active: {m.currentOrderCode ?? 'None'} · Pending: {m.pendingOrders} · Completed: {m.completedOrders}
                    </div>
                    {m.reportedIssues > 0 && (
                      <div className="text-xs font-semibold text-red-700">
                        {m.reportedIssues} reported issue(s) requiring attention
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {showInviteModal && (
                <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
                  <form onSubmit={handleInviteMember} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-3">
                    <h3 className="font-display text-lg font-semibold text-[#102A43]">Invite Delivery Team Member</h3>
                    <input required placeholder="Full Name" value={newMember.fullName} onChange={(e) => setNewMember({ ...newMember, fullName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required type="email" placeholder="Email" value={newMember.email} onChange={(e) => setNewMember({ ...newMember, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required type="password" minLength={8} placeholder="Password (min 8 chars)" value={newMember.password} onChange={(e) => setNewMember({ ...newMember, password: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input placeholder="Driver License Number" value={newMember.licenseNumber} onChange={(e) => setNewMember({ ...newMember, licenseNumber: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" onClick={() => setShowInviteModal(false)} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
                      <button type="submit" className="px-4 py-2 bg-[#10B981] text-white text-sm font-semibold rounded-lg">Add Member</button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {tab === 'charging' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="font-display text-base font-semibold text-[#102A43]">Fleet Charging Schedules</h2>
                <button
                  onClick={() => setTab('ai')}
                  className="text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  Open Smart Charging Optimizer →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2 pr-4">Vehicle</th>
                      <th className="py-2 pr-4">Station / Slot</th>
                      <th className="py-2 pr-4 text-right">SoC</th>
                      <th className="py-2 pr-4 text-right">Energy</th>
                      <th className="py-2 pr-4 text-right">Duration</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((sc) => (
                      <tr key={sc.id}>
                        <td className="py-3 pr-4 font-mono font-medium">{sc.vehicleCode}</td>
                        <td className="py-3 pr-4">{sc.stationName} · {sc.slotNumber ?? '—'}</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{sc.startBatteryPct}% → {sc.targetBatteryPct}%</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{sc.energyRequiredKwh} kWh</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{sc.estimatedDurationMin} min</td>
                        <td className="py-3 text-xs font-medium">{sc.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <AiIntelligencePanel
              vehicles={vehicles}
              orders={orders}
              recommendations={recommendations}
              onRefresh={loadData}
            />
          )}
        </>
      )}
    </AppShell>
  );
}
