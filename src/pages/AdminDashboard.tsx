import { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Truck,
  Package,
  Users,
  BatteryCharging,
  Cpu,
  ShieldAlert,
  Download,
  Plus,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { AppShell } from '../components/AppShell.tsx';
import { FleetMap } from '../components/FleetMap.tsx';
import { AiIntelligencePanel } from '../components/AiIntelligencePanel.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AnalyticsSummary,
  Vehicle,
  DeliveryOrder,
  ChargingStation,
  ChargingSchedule,
  ManagedUser,
  Fleet,
  AiRecommendation,
  AuditLog,
  MaintenanceRecord,
} from '../types.ts';

const PIE_COLORS = ['#10B981', '#2563EB', '#64748B', '#DC2626'];

export function AdminDashboard() {
  const { apiFetch, token, lastEvent } = useAuth();
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [fleets, setFleets] = useState<Fleet[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [stations, setStations] = useState<ChargingStation[]>([]);
  const [schedules, setSchedules] = useState<ChargingSchedule[]>([]);
  const [usersList, setUsersList] = useState<ManagedUser[]>([]);
  const [recommendations, setRecommendations] = useState<AiRecommendation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecord[]>([]);

  // Filters & modals
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState('ALL');
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [showAddStation, setShowAddStation] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);

  const [newVehicle, setNewVehicle] = useState({
    vehicleCode: '',
    registrationNumber: '',
    model: 'Ford E-Transit',
    fleetId: 1,
    batteryCapacityKwh: 68,
    currentBatteryPct: 90,
    maxPayloadKg: 1400,
    energyEfficiencyKwhPerKm: 0.24,
    currentLocationName: 'Central Depot',
    currentLat: 1.3073,
    currentLng: 103.8618,
  });

  const [newStation, setNewStation] = useState({
    stationCode: '',
    name: '',
    address: '',
    lat: 1.312,
    lng: 103.845,
    totalSlots: 4,
    maxPowerKw: 120,
    chargerType: 'DC_FAST' as const,
    costPerKwh: 0.34,
  });

  const [newUser, setNewUser] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'FLEET_MANAGER' as 'FLEET_MANAGER' | 'DELIVERY_MEMBER',
    fleetId: 1,
    phone: '',
  });

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [an, fl, vh, or, st, sc, us, rc, au, mn] = await Promise.all([
        apiFetch<{ analytics: AnalyticsSummary }>('/api/analytics/admin'),
        apiFetch<{ fleets: Fleet[] }>('/api/fleets'),
        apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles'),
        apiFetch<{ deliveries: DeliveryOrder[] }>('/api/deliveries'),
        apiFetch<{ stations: ChargingStation[] }>('/api/charging/stations'),
        apiFetch<{ schedules: ChargingSchedule[] }>('/api/charging/schedules'),
        apiFetch<{ users: ManagedUser[] }>('/api/users'),
        apiFetch<{ recommendations: AiRecommendation[] }>('/api/ai/recommendations'),
        apiFetch<{ logs: AuditLog[] }>('/api/audit'),
        apiFetch<{ maintenance: MaintenanceRecord[] }>('/api/maintenance'),
      ]);
      setAnalytics(an.analytics);
      setFleets(fl.fleets);
      if (fl.fleets[0]) {
        setNewVehicle((p) => ({ ...p, fleetId: p.fleetId || fl.fleets[0].id }));
        setNewUser((p) => ({ ...p, fleetId: p.fleetId || fl.fleets[0].id }));
      }
      setVehicles(vh.vehicles);
      setOrders(or.deliveries);
      setStations(st.stations);
      setSchedules(sc.schedules);
      setUsersList(us.users);
      setRecommendations(rc.recommendations);
      setAuditLogs(au.logs);
      setMaintenance(mn.maintenance);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (lastEvent && ['delivery:updated', 'vehicle:updated', 'charging:updated', 'reoptimization:created', 'analytics:refresh'].includes(lastEvent.type)) {
      loadAll();
    }
  }, [lastEvent, loadAll]);

  const showNotice = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  const downloadCsv = async () => {
    try {
      const res = await fetch('/api/reports/csv', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'voltsync-admin-report.csv';
      a.click();
      URL.revokeObjectURL(url);
      showNotice('CSV report downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed');
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/vehicles', { method: 'POST', body: JSON.stringify(newVehicle) });
      setShowAddVehicle(false);
      setNewVehicle((p) => ({ ...p, vehicleCode: '', registrationNumber: '' }));
      showNotice('EV vehicle added to PostgreSQL.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add vehicle');
    }
  };

  const handleDeleteVehicle = async (id: number, code: string) => {
    try {
      await apiFetch(`/api/vehicles/${id}`, { method: 'DELETE' });
      showNotice(`Removed vehicle ${code}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete vehicle');
    }
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/charging/stations', { method: 'POST', body: JSON.stringify(newStation) });
      setShowAddStation(false);
      setNewStation((p) => ({ ...p, stationCode: '', name: '', address: '' }));
      showNotice('Charging station created with slots.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add charging station');
    }
  };

  const toggleStationStatus = async (s: ChargingStation) => {
    const next = s.status === 'OPERATIONAL' ? 'OFFLINE' : 'OPERATIONAL';
    try {
      await apiFetch(`/api/charging/stations/${s.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: next }),
      });
      showNotice(`${s.name} marked ${next}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(newUser) });
      setShowAddUser(false);
      setNewUser((p) => ({ ...p, fullName: '', email: '', password: '', phone: '' }));
      showNotice('User account provisioned.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const toggleUserActive = async (u: ManagedUser) => {
    try {
      await apiFetch(`/api/users/${u.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      showNotice(`${u.fullName} ${u.isActive ? 'deactivated' : 'activated'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account');
    }
  };

  const resetDemoData = async () => {
    try {
      setLoading(true);
      await apiFetch('/api/admin/reset-demo', { method: 'POST' });
      showNotice('Demo dataset reset cleanly in PostgreSQL.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo reset failed');
      setLoading(false);
    }
  };

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'fleet', label: 'Fleet Vehicles', icon: Truck },
    { id: 'deliveries', label: 'All Deliveries', icon: Package },
    { id: 'charging', label: 'Charging Hubs', icon: BatteryCharging },
    { id: 'users', label: 'Users & Teams', icon: Users },
    { id: 'ai', label: 'AI Intelligence', icon: Cpu },
    { id: 'audit', label: 'Audit & Settings', icon: ShieldAlert },
  ];

  const pageTitles: Record<string, string> = {
    overview: 'Admin Fleet Overview',
    fleet: 'Fleet Vehicle Management',
    deliveries: 'All Delivery Orders',
    charging: 'Charging Infrastructure',
    users: 'User & Role Management',
    ai: 'AI Intelligence Center',
    audit: 'Audit Logs & System Settings',
  };

  const filteredVehicles = vehicles.filter((v) =>
    `${v.vehicleCode} ${v.model} ${v.registrationNumber} ${v.fleetName ?? ''}`
      .toLowerCase()
      .includes(vehicleSearch.toLowerCase()),
  );

  const filteredOrders = orders.filter((o) => orderFilter === 'ALL' || o.status === orderFilter);

  const managers = usersList.filter((u) => u.role === 'FLEET_MANAGER');
  const drivers = usersList.filter((u) => u.role === 'DELIVERY_MEMBER');

  return (
    <AppShell
      roleLabel="Platform Administrator"
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
      pageTitle={pageTitles[tab]}
      headerAction={
        <button
          onClick={downloadCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      }
    >
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {toast && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{toast}</div>
      )}

      {loading && !analytics ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* OVERVIEW */}
          {tab === 'overview' && analytics && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Registered EVs</div>
                  <div className="font-mono text-2xl font-semibold text-[#102A43] tabular-nums mt-1">
                    {analytics.totalVehicles}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.availableVehicles} available · {analytics.deliveringVehicles} delivering
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Total Deliveries</div>
                  <div className="font-mono text-2xl font-semibold text-[#102A43] tabular-nums mt-1">
                    {analytics.totalOrders}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.completedOrders} completed · {analytics.delayedOrders} delayed/issues
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Avg Battery Utilization</div>
                  <div className="font-mono text-2xl font-semibold text-[#2563EB] tabular-nums mt-1">
                    {analytics.avgBatteryPct}%
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {analytics.lowBatteryVehicles} low SoC (&lt;30%) · {analytics.chargingVehicles} charging
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Est. Energy Consumed</div>
                  <div className="font-mono text-2xl font-semibold text-[#059669] tabular-nums mt-1">
                    {analytics.totalEnergyKwh} kWh
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    ~{analytics.estimatedEnergySavingsKwh} kWh est. savings · {analytics.stationUtilizationPct}% hub load
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                    Fleet Battery State of Charge (%)
                  </h2>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.vehicleBreakdown}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="vehicleCode" tick={{ fontSize: 11 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="batteryPct" name="Battery %" fill="#2563EB" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                    Delivery Status Breakdown
                  </h2>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={analytics.statusDistribution}
                          dataKey="count"
                          nameKey="status"
                          cx="50%"
                          cy="50%"
                          outerRadius={80}
                          label
                        >
                          {analytics.statusDistribution.map((_, idx) => (
                            <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="font-display text-base font-semibold text-[#102A43]">
                    Live Fleet &amp; Charging Station Map (OpenStreetMap)
                  </h2>
                  <div className="text-xs text-slate-500">
                    Blue: EV · Red: Low SoC (&lt;30%) · Green: Charging Hub
                  </div>
                </div>
                <FleetMap
                  heightClass="h-80"
                  markers={[
                    ...vehicles.map((v) => ({
                      id: `v-${v.id}`,
                      lat: v.currentLat,
                      lng: v.currentLng,
                      title: `${v.vehicleCode} · ${v.model}`,
                      subtitle: `Battery ${v.currentBatteryPct}% · ${v.status} · ${v.fleetName}`,
                      kind: (v.currentBatteryPct < 30 ? 'low-battery' : 'vehicle') as 'low-battery' | 'vehicle',
                    })),
                    ...stations.map((s) => ({
                      id: `s-${s.id}`,
                      lat: s.lat,
                      lng: s.lng,
                      title: s.name,
                      subtitle: `${s.availableSlots}/${s.totalSlots} slots free · ${s.maxPowerKw} kW · ${s.status}`,
                      kind: 'station' as const,
                    })),
                  ]}
                />
              </div>
            </div>
          )}

          {/* FLEET MANAGEMENT */}
          {tab === 'fleet' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <input
                  type="search"
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                  placeholder="Filter by code, model, plate, or fleet..."
                  className="w-full sm:w-80 px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
                />
                <button
                  onClick={() => setShowAddVehicle(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102A43] text-white text-sm font-medium rounded-lg hover:bg-[#1b3a57] whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Add EV Vehicle
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2.5 pr-4">Code / Reg</th>
                      <th className="py-2.5 pr-4">Model</th>
                      <th className="py-2.5 pr-4">Fleet</th>
                      <th className="py-2.5 pr-4 text-right">Battery</th>
                      <th className="py-2.5 pr-4 text-right">Payload</th>
                      <th className="py-2.5 pr-4 text-right">Eff. (kWh/km)</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Driver</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredVehicles.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4">
                          <div className="font-mono font-semibold text-[#102A43]">{v.vehicleCode}</div>
                          <div className="text-xs text-slate-500 font-mono">{v.registrationNumber}</div>
                        </td>
                        <td className="py-3 pr-4 text-slate-800">{v.model}</td>
                        <td className="py-3 pr-4 text-slate-600">{v.fleetName}</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">
                          <span className={v.currentBatteryPct < 30 ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                            {v.currentBatteryPct}%
                          </span>
                          <div className="text-[11px] text-slate-400">{v.batteryCapacityKwh} kWh</div>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{v.maxPayloadKg} kg</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{v.energyEfficiencyKwhPerKm}</td>
                        <td className="py-3 pr-4 text-xs font-medium text-slate-700">{v.status}</td>
                        <td className="py-3 pr-4 text-slate-600">{v.assignedMemberName ?? 'Unassigned'}</td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => handleDeleteVehicle(v.id, v.vehicleCode)}
                            className="p-1.5 text-slate-400 hover:text-red-700"
                            aria-label={`Delete ${v.vehicleCode}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {showAddVehicle && (
                <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
                  <form
                    onSubmit={handleAddVehicle}
                    className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-6 space-y-4"
                  >
                    <h3 className="font-display text-lg font-semibold text-[#102A43]">Register New EV Vehicle</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        required
                        placeholder="Code (e.g., EV-011)"
                        value={newVehicle.vehicleCode}
                        onChange={(e) => setNewVehicle({ ...newVehicle, vehicleCode: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        required
                        placeholder="Registration No."
                        value={newVehicle.registrationNumber}
                        onChange={(e) => setNewVehicle({ ...newVehicle, registrationNumber: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        required
                        placeholder="Model"
                        value={newVehicle.model}
                        onChange={(e) => setNewVehicle({ ...newVehicle, model: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <select
                        value={newVehicle.fleetId}
                        onChange={(e) => setNewVehicle({ ...newVehicle, fleetId: Number(e.target.value) })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                      >
                        {fleets.map((f) => (
                          <option key={f.id} value={f.id}>{f.name}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        required
                        placeholder="Battery kWh"
                        value={newVehicle.batteryCapacityKwh}
                        onChange={(e) => setNewVehicle({ ...newVehicle, batteryCapacityKwh: Number(e.target.value) })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        type="number"
                        required
                        min={0}
                        max={100}
                        placeholder="SoC %"
                        value={newVehicle.currentBatteryPct}
                        onChange={(e) => setNewVehicle({ ...newVehicle, currentBatteryPct: Number(e.target.value) })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        type="number"
                        required
                        placeholder="Max Payload kg"
                        value={newVehicle.maxPayloadKg}
                        onChange={(e) => setNewVehicle({ ...newVehicle, maxPayloadKg: Number(e.target.value) })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                      <input
                        type="number"
                        step="0.01"
                        required
                        placeholder="kWh/km"
                        value={newVehicle.energyEfficiencyKwhPerKm}
                        onChange={(e) => setNewVehicle({ ...newVehicle, energyEfficiencyKwhPerKm: Number(e.target.value) })}
                        className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" onClick={() => setShowAddVehicle(false)} className="px-4 py-2 text-sm text-slate-600">
                        Cancel
                      </button>
                      <button type="submit" className="px-4 py-2 bg-[#2563EB] text-white text-sm font-semibold rounded-lg">
                        Save Vehicle
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {/* ALL DELIVERIES */}
          {tab === 'deliveries' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                {['ALL', 'PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'DELAYED', 'ISSUE_REPORTED'].map((s) => (
                  <button
                    key={s}
                    onClick={() => setOrderFilter(s)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                      orderFilter === s ? 'bg-white text-[#102A43] shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {s.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2.5 pr-4">Order</th>
                      <th className="py-2.5 pr-4">Fleet</th>
                      <th className="py-2.5 pr-4">Customer / Destination</th>
                      <th className="py-2.5 pr-4 text-right">Weight</th>
                      <th className="py-2.5 pr-4">Priority</th>
                      <th className="py-2.5 pr-4">Assigned EV</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Est. Energy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOrders.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-mono font-semibold text-[#102A43]">{o.orderCode}</td>
                        <td className="py-3 pr-4 text-slate-600">{o.fleetName}</td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-slate-900">{o.customerName}</div>
                          <div className="text-xs text-slate-500">{o.deliveryAddress}</div>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{o.packageWeightKg} kg</td>
                        <td className={`py-3 pr-4 text-xs font-semibold ${o.priority === 'URGENT' ? 'text-red-700' : o.priority === 'HIGH' ? 'text-amber-700' : 'text-slate-600'}`}>
                          {o.priority}
                        </td>
                        <td className="py-3 pr-4 text-slate-700 font-mono">{o.vehicleCode ?? '—'}</td>
                        <td className="py-3 pr-4 text-xs font-medium text-slate-700">{o.status.replace('_', ' ')}</td>
                        <td className="py-3 text-right font-mono tabular-nums">
                          {o.actualEnergyKwh ?? o.estimatedEnergyKwh ?? 0} kWh
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CHARGING STATIONS */}
          {tab === 'charging' && (
            <div className="space-y-6">
              <div className="flex justify-end">
                <button
                  onClick={() => setShowAddStation(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102A43] text-white text-sm font-medium rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  Add Charging Station
                </button>
              </div>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {stations.map((s) => (
                  <div key={s.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-display font-semibold text-[#102A43]">{s.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5">{s.address}</div>
                        </div>
                        <span className={`text-xs font-semibold ${s.status === 'OPERATIONAL' ? 'text-emerald-700' : 'text-red-700'}`}>
                          {s.status}
                        </span>
                      </div>
                      <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <div className="text-slate-400">Slots Free</div>
                          <div className="font-mono font-semibold text-[#102A43] tabular-nums">{s.availableSlots}/{s.totalSlots}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">Max Power</div>
                          <div className="font-mono font-semibold text-[#102A43] tabular-nums">{s.maxPowerKw} kW</div>
                        </div>
                        <div>
                          <div className="text-slate-400">Tariff</div>
                          <div className="font-mono font-semibold text-[#102A43] tabular-nums">${s.costPerKwh}/kWh</div>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => toggleStationStatus(s)}
                      className="w-full py-2 border border-slate-300 text-xs font-medium rounded-lg hover:bg-slate-50"
                    >
                      Mark {s.status === 'OPERATIONAL' ? 'Offline' : 'Operational'}
                    </button>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="font-display text-base font-semibold text-[#102A43] mb-3">
                  Active &amp; Scheduled Charging Sessions
                </h3>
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
                          <td className="py-2.5 pr-4 font-mono font-medium">{sc.vehicleCode}</td>
                          <td className="py-2.5 pr-4 text-slate-700">{sc.stationName} · {sc.slotNumber ?? '—'}</td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{sc.startBatteryPct}% → {sc.targetBatteryPct}%</td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{sc.energyRequiredKwh} kWh</td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{sc.estimatedDurationMin} min</td>
                          <td className="py-2.5 text-xs font-medium text-slate-700">{sc.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {showAddStation && (
                <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
                  <form onSubmit={handleAddStation} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-3">
                    <h3 className="font-display text-lg font-semibold text-[#102A43]">Add Charging Station</h3>
                    <input required placeholder="Station Code" value={newStation.stationCode} onChange={(e) => setNewStation({ ...newStation, stationCode: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required placeholder="Station Name" value={newStation.name} onChange={(e) => setNewStation({ ...newStation, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required placeholder="Address" value={newStation.address} onChange={(e) => setNewStation({ ...newStation, address: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="grid grid-cols-2 gap-3">
                      <input type="number" required placeholder="Slots" value={newStation.totalSlots} onChange={(e) => setNewStation({ ...newStation, totalSlots: Number(e.target.value) })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                      <input type="number" required placeholder="Power kW" value={newStation.maxPowerKw} onChange={(e) => setNewStation({ ...newStation, maxPowerKw: Number(e.target.value) })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" onClick={() => setShowAddStation(false)} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
                      <button type="submit" className="px-4 py-2 bg-[#10B981] text-white text-sm font-semibold rounded-lg">Create Station</button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {/* USERS MANAGEMENT */}
          {tab === 'users' && (
            <div className="space-y-6">
              <div className="flex justify-end">
                <button
                  onClick={() => setShowAddUser(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#102A43] text-white text-sm font-medium rounded-lg"
                >
                  <Plus className="w-4 h-4" />
                  Invite Manager / Driver
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                  Fleet Managers ({managers.length})
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                        <th className="py-2 pr-4">Name</th>
                        <th className="py-2 pr-4">Email</th>
                        <th className="py-2 pr-4">Assigned Fleet</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {managers.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2.5 pr-4 font-medium text-[#102A43]">{u.fullName}</td>
                          <td className="py-2.5 pr-4 text-slate-600 font-mono text-xs">{u.email}</td>
                          <td className="py-2.5 pr-4 text-slate-700">{u.fleetName ?? '—'}</td>
                          <td className={`py-2.5 pr-4 text-xs font-medium ${u.isActive ? 'text-emerald-700' : 'text-red-700'}`}>
                            {u.isActive ? 'Active' : 'Suspended'}
                          </td>
                          <td className="py-2.5 text-right">
                            <button onClick={() => toggleUserActive(u)} className="text-xs font-medium text-[#2563EB] hover:underline">
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-base font-semibold text-[#102A43] mb-3">
                  Delivery Team Members ({drivers.length})
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                        <th className="py-2 pr-4">Name</th>
                        <th className="py-2 pr-4">Email</th>
                        <th className="py-2 pr-4">Fleet</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drivers.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2.5 pr-4 font-medium text-[#102A43]">{u.fullName}</td>
                          <td className="py-2.5 pr-4 text-slate-600 font-mono text-xs">{u.email}</td>
                          <td className="py-2.5 pr-4 text-slate-700">{u.fleetName ?? '—'}</td>
                          <td className={`py-2.5 pr-4 text-xs font-medium ${u.isActive ? 'text-emerald-700' : 'text-red-700'}`}>
                            {u.isActive ? 'Active' : 'Suspended'}
                          </td>
                          <td className="py-2.5 text-right">
                            <button onClick={() => toggleUserActive(u)} className="text-xs font-medium text-[#2563EB] hover:underline">
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {showAddUser && (
                <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
                  <form onSubmit={handleAddUser} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-3">
                    <h3 className="font-display text-lg font-semibold text-[#102A43]">Provision Account</h3>
                    <input required placeholder="Full Name" value={newUser.fullName} onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required type="email" placeholder="Email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <input required type="password" minLength={8} placeholder="Temp Password (min 8 chars)" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="grid grid-cols-2 gap-3">
                      <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as 'FLEET_MANAGER' | 'DELIVERY_MEMBER' })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
                        <option value="FLEET_MANAGER">Fleet Manager</option>
                        <option value="DELIVERY_MEMBER">Delivery Member</option>
                      </select>
                      <select value={newUser.fleetId} onChange={(e) => setNewUser({ ...newUser, fleetId: Number(e.target.value) })} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
                        {fleets.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      </select>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" onClick={() => setShowAddUser(false)} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
                      <button type="submit" className="px-4 py-2 bg-[#2563EB] text-white text-sm font-semibold rounded-lg">Create User</button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}

          {/* AI INTELLIGENCE CENTER */}
          {tab === 'ai' && (
            <AiIntelligencePanel
              vehicles={vehicles}
              orders={orders}
              recommendations={recommendations}
              onRefresh={loadAll}
            />
          )}

          {/* AUDIT & SETTINGS */}
          {tab === 'audit' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#102A43]">Demo Dataset Control</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Restores the 10 EVs, 3 fleet managers, 10 delivery members, 5 charging hubs, and 20 sample orders in PostgreSQL.
                  </p>
                </div>
                <button
                  onClick={resetDemoData}
                  className="inline-flex items-center gap-2 px-4 py-2 border border-red-300 text-red-700 text-sm font-medium rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-4 h-4" />
                  Reset Demo Data
                </button>
              </div>

              {maintenance.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h3 className="font-display text-base font-semibold text-[#102A43] mb-3">
                    Reported Vehicle Maintenance Issues ({maintenance.length})
                  </h3>
                  <div className="divide-y divide-slate-100">
                    {maintenance.map((m) => (
                      <div key={m.id} className="py-3 text-sm">
                        <div className="font-medium text-[#102A43]">
                          {m.vehicleCode} · {m.issueType} · <span className="text-xs text-amber-700">{m.severity}</span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">{m.description}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="font-display text-base font-semibold text-[#102A43] mb-3">
                  System Audit Log
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-slate-500">
                        <th className="py-2 pr-4">Timestamp</th>
                        <th className="py-2 pr-4">Actor</th>
                        <th className="py-2 pr-4">Role</th>
                        <th className="py-2 pr-4">Action</th>
                        <th className="py-2">Entity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2 pr-4 font-mono tabular-nums text-slate-500">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2 pr-4 font-mono text-slate-700">{log.actorEmail ?? 'system'}</td>
                          <td className="py-2 pr-4 text-slate-600">{log.actorRole}</td>
                          <td className="py-2 pr-4 font-semibold text-[#102A43]">{log.action}</td>
                          <td className="py-2 text-slate-600 font-mono">{log.entityType} #{log.entityId ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}
