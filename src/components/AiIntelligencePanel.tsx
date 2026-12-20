import { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Cpu, Truck, Map as MapIcon, BatteryCharging, RefreshCw, Check, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  Vehicle,
  DeliveryOrder,
  AiRecommendation,
  RouteOptimizationResponse,
} from '../types.ts';
import { FleetMap } from './FleetMap.tsx';

interface AiCenterProps {
  vehicles: Vehicle[];
  orders: DeliveryOrder[];
  recommendations: AiRecommendation[];
  onRefresh: () => Promise<void>;
}

interface EnergyPredictionResult {
  predictedEnergyKwh: number;
  batteryPctConsumed: number;
  expectedRemainingPct: number;
  estimatedRemainingRangeKm: number;
  confidenceIntervalKwh: [number, number];
  modelName: string;
  isSimulatedTraining: boolean;
  metrics: { maeKwh: number; rmseKwh: number; r2Score: number; trainingSamples: number; treeCount: number };
  featureBreakdown: Array<{ feature: string; impactKwh: number }>;
}

interface AllocationDecision {
  orderId: number;
  orderCode: string;
  selectedVehicleId: number | null;
  selectedVehicleCode: string | null;
  selectedVehicleModel: string | null;
  selectedMemberName: string | null;
  estimatedDistanceKm: number;
  predictedEnergyKwh: number;
  expectedRemainingBatteryPct: number;
  reason: string;
  alternatives: Array<{
    vehicleCode: string;
    model: string;
    predictedEnergyKwh: number;
    expectedRemainingBatteryPct: number;
  }>;
  rejected: Array<{ vehicleCode: string; reason: string }>;
}

interface ChargingPlan {
  vehicleCode: string;
  stationName: string;
  slotNumber: string;
  startBatteryPct: number;
  targetBatteryPct: number;
  energyRequiredKwh: number;
  estimatedDurationMin: number;
  priority: string;
  notes: string;
}

export function AiIntelligencePanel({
  vehicles,
  orders,
  recommendations,
  onRefresh,
}: AiCenterProps) {
  const { apiFetch } = useAuth();
  const [subTab, setSubTab] = useState<'energy' | 'allocate' | 'route' | 'charging' | 'reopt'>('energy');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Module 1: Energy Prediction
  const [predVehicleId, setPredVehicleId] = useState<number>(vehicles[0]?.id ?? 0);
  const [distanceKm, setDistanceKm] = useState(24);
  const [durationMin, setDurationMin] = useState(42);
  const [payloadKg, setPayloadKg] = useState(380);
  const [traffic, setTraffic] = useState<'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE'>('MODERATE');
  const [road, setRoad] = useState<'DRY' | 'WET' | 'URBAN_STOP_GO' | 'HIGHWAY'>('URBAN_STOP_GO');
  const [elevationM, setElevationM] = useState(18);
  const [energyResult, setEnergyResult] = useState<EnergyPredictionResult | null>(null);

  // Module 2: Allocation
  const [allocResult, setAllocResult] = useState<AllocationDecision[] | null>(null);

  // Module 3: Route Optimization
  const [routeOrderId, setRouteOrderId] = useState<number>(orders[0]?.id ?? 0);
  const [routeTraffic, setRouteTraffic] = useState<'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE'>('MODERATE');
  const [routeResult, setRouteResult] = useState<RouteOptimizationResponse | null>(null);

  // Module 4: Charging
  const [chargeThreshold, setChargeThreshold] = useState(55);
  const [chargingPlans, setChargingPlans] = useState<ChargingPlan[] | null>(null);

  // Module 5: Dynamic Re-optimization
  const [triggerEvent, setTriggerEvent] = useState('LOW_BATTERY_DROP');
  const [triggerDetails, setTriggerDetails] = useState('');

  const runEnergyPrediction = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ prediction: EnergyPredictionResult }>('/api/ai/predict-energy', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: predVehicleId || undefined,
          distanceKm: Number(distanceKm),
          durationMin: Number(durationMin),
          payloadKg: Number(payloadKg),
          trafficCondition: traffic,
          roadCondition: road,
          elevationGainM: Number(elevationM),
        }),
      });
      setEnergyResult(res.prediction);
      setNotice('Energy prediction computed and logged to PostgreSQL.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prediction failed');
    } finally {
      setBusy(false);
    }
  };

  const runAllocation = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ decisions: AllocationDecision[]; evaluatedOrders: number }>(
        '/api/ai/allocate-vehicles',
        { method: 'POST', body: JSON.stringify({ saveRecommendations: true }) },
      );
      setAllocResult(res.decisions);
      setNotice(`Evaluated ${res.evaluatedOrders} pending/delayed order(s). Proposals saved for manager approval.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Allocation failed');
    } finally {
      setBusy(false);
    }
  };

  const runRouteOpt = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const selectedOrder = orders.find((o) => o.id === routeOrderId) ?? orders[0];
      if (!selectedOrder) {
        throw new Error('Create or select a delivery order to optimize its route.');
      }
      const res = await apiFetch<{ route: RouteOptimizationResponse }>('/api/ai/optimize-route', {
        method: 'POST',
        body: JSON.stringify({
          orderId: selectedOrder.id,
          trafficCondition: routeTraffic,
          priority: selectedOrder.priority,
        }),
      });
      setRouteResult(res.route);
      setNotice(`Route evaluated via ${res.route.routingSource === 'OSRM' ? 'live OpenStreetMap OSRM' : 'estimated fallback corridor'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Route optimization failed');
    } finally {
      setBusy(false);
    }
  };

  const runChargingOpt = async (apply: boolean) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ plans: ChargingPlan[] }>('/api/ai/optimize-charging', {
        method: 'POST',
        body: JSON.stringify({ thresholdPct: chargeThreshold, apply }),
      });
      setChargingPlans(res.plans);
      setNotice(
        apply
          ? `Applied ${res.plans.length} conflict-free charging slot(s) to database.`
          : `Simulated ${res.plans.length} charging recommendation(s).`,
      );
      if (apply) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Charging optimization failed');
    } finally {
      setBusy(false);
    }
  };

  const runReopt = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ proposalsCreated: number; atRiskOrdersEvaluated: number }>(
        '/api/ai/reoptimize-fleet',
        {
          method: 'POST',
          body: JSON.stringify({ triggerEvent, details: triggerDetails }),
        },
      );
      setNotice(
        `Scanned ${res.atRiskOrdersEvaluated} at-risk order(s). Created ${res.proposalsCreated} approval-required proposal(s).`,
      );
      setTriggerDetails('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-optimization failed');
    } finally {
      setBusy(false);
    }
  };

  const decideRec = async (id: number, decision: 'APPROVE' | 'REJECT') => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/ai/recommendations/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setNotice(`Recommendation ${decision === 'APPROVE' ? 'approved and driver notified' : 'rejected'}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const selectedRouteOrder = orders.find((o) => o.id === routeOrderId) ?? orders[0];

  const tabs = [
    { id: 'energy', label: 'Energy ML Prediction', icon: Cpu },
    { id: 'allocate', label: 'Vehicle Allocation', icon: Truck },
    { id: 'route', label: 'OSRM Route Optimizer', icon: MapIcon },
    { id: 'charging', label: 'Smart Charging', icon: BatteryCharging },
    { id: 'reopt', label: 'Dynamic Re-Optimization', icon: RefreshCw },
  ] as const;

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => {
                setSubTab(t.id);
                setError(null);
                setNotice(null);
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white text-[#102A43] shadow-sm'
                  : 'text-slate-600 hover:text-[#102A43]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {/* 1. Energy Prediction */}
      {subTab === 'energy' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#102A43]">
                Predictive Energy Consumption
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Random Forest regression ensemble trained on physics-informed EV trip records (simulated training dataset).
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Electric Vehicle</label>
              <select
                value={predVehicleId}
                onChange={(e) => setPredVehicleId(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.vehicleCode} · {v.model} ({v.currentBatteryPct}% SoC · {v.batteryCapacityKwh} kWh)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Distance (km)</label>
                <input
                  type="number"
                  min={1}
                  max={400}
                  value={distanceKm}
                  onChange={(e) => setDistanceKm(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Est. Duration (min)</label>
                <input
                  type="number"
                  min={2}
                  max={600}
                  value={durationMin}
                  onChange={(e) => setDurationMin(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payload (kg)</label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={payloadKg}
                  onChange={(e) => setPayloadKg(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Elevation Gain (m)</label>
                <input
                  type="number"
                  min={-100}
                  max={1000}
                  value={elevationM}
                  onChange={(e) => setElevationM(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Traffic</label>
                <select
                  value={traffic}
                  onChange={(e) => setTraffic(e.target.value as typeof traffic)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="LOW">Low</option>
                  <option value="MODERATE">Moderate</option>
                  <option value="HIGH">High</option>
                  <option value="SEVERE">Severe</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Road Condition</label>
                <select
                  value={road}
                  onChange={(e) => setRoad(e.target.value as typeof road)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="HIGHWAY">Highway</option>
                  <option value="DRY">Dry Arterial</option>
                  <option value="WET">Wet</option>
                  <option value="URBAN_STOP_GO">Urban Stop-Go</option>
                </select>
              </div>
            </div>

            <button
              onClick={runEnergyPrediction}
              disabled={busy}
              className="w-full py-2.5 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8] disabled:opacity-60"
            >
              {busy ? 'Running Random Forest Model...' : 'Predict Energy Consumption'}
            </button>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            {!energyResult ? (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center text-slate-500">
                <Cpu className="w-8 h-8 text-slate-300 mb-2" />
                <p className="text-sm font-medium text-slate-700">Ready to predict route energy</p>
                <p className="text-xs mt-1 max-w-sm">
                  Select a vehicle and route conditions to estimate kWh draw, battery drop, remaining range, and model error metrics.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="p-3 bg-[#F8FAFC] rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Predicted Draw</div>
                    <div className="font-mono text-xl font-semibold text-[#102A43] tabular-nums mt-0.5">
                      {energyResult.predictedEnergyKwh} kWh
                    </div>
                  </div>
                  <div className="p-3 bg-[#F8FAFC] rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Battery Used</div>
                    <div className="font-mono text-xl font-semibold text-[#2563EB] tabular-nums mt-0.5">
                      {energyResult.batteryPctConsumed}%
                    </div>
                  </div>
                  <div className="p-3 bg-[#F8FAFC] rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Remaining SoC</div>
                    <div
                      className={`font-mono text-xl font-semibold tabular-nums mt-0.5 ${
                        energyResult.expectedRemainingPct < 20 ? 'text-red-700' : 'text-[#059669]'
                      }`}
                    >
                      {energyResult.expectedRemainingPct}%
                    </div>
                  </div>
                  <div className="p-3 bg-[#F8FAFC] rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Est. Range Left</div>
                    <div className="font-mono text-xl font-semibold text-[#102A43] tabular-nums mt-0.5">
                      {energyResult.estimatedRemainingRangeKm} km
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 pb-3">
                  <span>{energyResult.modelName}</span>
                  <span>·</span>
                  <span>MAE: {energyResult.metrics.maeKwh} kWh</span>
                  <span>·</span>
                  <span>RMSE: {energyResult.metrics.rmseKwh} kWh</span>
                  <span>·</span>
                  <span>R²: {energyResult.metrics.r2Score}</span>
                  <span>·</span>
                  <span>Simulated Training ({energyResult.metrics.trainingSamples} trips)</span>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-[#102A43] mb-3">Feature Energy Impact (kWh)</h3>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={energyResult.featureBreakdown} layout="vertical" margin={{ left: 20, right: 20 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis type="number" tick={{ fontSize: 11 }} />
                        <YAxis dataKey="feature" type="category" width={145} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="impactKwh" fill="#2563EB" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Smart Vehicle Allocation */}
      {subTab === 'allocate' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#102A43]">
                AI Vehicle &amp; Driver Allocation
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Evaluates battery reserve (&gt;=15%), payload capacity, deadhead distance, priority deadlines, and driver availability.
              </p>
            </div>
            <button
              onClick={runAllocation}
              disabled={busy}
              className="px-5 py-2.5 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {busy ? 'Optimizing...' : 'Generate AI Assignment'}
            </button>
          </div>

          {allocResult ? (
            <div className="space-y-4">
              {allocResult.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No pending or delayed deliveries require allocation right now.
                </div>
              ) : (
                allocResult.map((d) => (
                  <div key={d.orderId} className="p-4 rounded-lg border border-slate-200 bg-[#F8FAFC] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-[#102A43]">
                        {d.orderCode}{' '}
                        <span className="font-normal text-slate-500">
                          → {d.selectedVehicleCode ? `${d.selectedVehicleCode} (${d.selectedVehicleModel})` : 'No eligible vehicle'}
                        </span>
                      </div>
                      {d.selectedMemberName && (
                        <div className="text-xs text-slate-600">
                          Driver: <span className="font-medium text-[#102A43]">{d.selectedMemberName}</span>
                          {' · '}
                          <span className="font-mono tabular-nums">{d.predictedEnergyKwh} kWh</span>
                          {' · '}
                          <span className="font-mono tabular-nums">{d.expectedRemainingBatteryPct}% SoC left</span>
                        </div>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{d.reason}</p>
                    {d.alternatives.length > 0 && (
                      <div className="text-xs text-slate-500 pt-1">
                        Alternatives:{' '}
                        {d.alternatives
                          .map((a) => `${a.vehicleCode} (${a.predictedEnergyKwh} kWh, ${a.expectedRemainingBatteryPct}% left)`)
                          .join(' · ')}
                      </div>
                    )}
                    {d.rejected.length > 0 && (
                      <div className="text-xs text-amber-800 pt-1">
                        Rejected: {d.rejected.slice(0, 3).map((r) => `${r.vehicleCode} (${r.reason})`).join(' · ')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="p-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Click <strong>Generate AI Assignment</strong> to evaluate pending orders against your current fleet.
            </div>
          )}
        </div>
      )}

      {/* 3. OSRM Route Optimization */}
      {subTab === 'route' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-end gap-4">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">Delivery Order</label>
              <select
                value={routeOrderId}
                onChange={(e) => setRouteOrderId(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderCode} · {o.pickupAddress} → {o.deliveryAddress} ({o.priority})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Traffic</label>
              <select
                value={routeTraffic}
                onChange={(e) => setRouteTraffic(e.target.value as typeof routeTraffic)}
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="LOW">Low</option>
                <option value="MODERATE">Moderate</option>
                <option value="HIGH">High</option>
                <option value="SEVERE">Severe</option>
              </select>
            </div>
            <button
              onClick={runRouteOpt}
              disabled={busy || orders.length === 0}
              className="px-5 py-2 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8] disabled:opacity-60 whitespace-nowrap"
            >
              {busy ? 'Routing...' : 'Optimize Route'}
            </button>
          </div>

          {routeResult && selectedRouteOrder && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-4 text-sm">
                <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200">
                  <div className="text-xs text-slate-500">Recommended Route</div>
                  <div className="font-mono text-lg font-semibold text-[#102A43] tabular-nums mt-1">
                    {routeResult.recommended.distanceKm} km · {routeResult.recommended.energyKwh} kWh
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                    ETA {routeResult.recommended.durationMin} min · {routeResult.recommended.batteryPctConsumed}% battery
                  </div>
                </div>
                {routeResult.alternative && (
                  <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <div className="text-xs text-slate-500">Alternative Corridor</div>
                    <div className="font-mono text-lg font-semibold text-slate-700 tabular-nums mt-1">
                      {routeResult.alternative.distanceKm} km · {routeResult.alternative.energyKwh} kWh
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      ETA {routeResult.alternative.durationMin} min · {routeResult.alternative.batteryPctConsumed}% battery
                    </div>
                  </div>
                )}
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-xs text-emerald-700">Estimated Energy Saved</div>
                  <div className="font-mono text-lg font-semibold text-[#059669] tabular-nums mt-1">
                    {routeResult.energySavedKwh} kWh
                  </div>
                  <div className="text-xs text-emerald-800 mt-0.5">
                    Source: {routeResult.routingSource === 'OSRM' ? 'OpenStreetMap OSRM' : 'Estimated Fallback'}
                  </div>
                </div>
              </div>

              <FleetMap
                heightClass="h-80"
                markers={[
                  {
                    id: 'pickup',
                    lat: selectedRouteOrder.pickupLat,
                    lng: selectedRouteOrder.pickupLng,
                    title: 'Pickup Depot',
                    subtitle: selectedRouteOrder.pickupAddress,
                    kind: 'pickup',
                  },
                  {
                    id: 'dest',
                    lat: selectedRouteOrder.deliveryLat,
                    lng: selectedRouteOrder.deliveryLng,
                    title: selectedRouteOrder.customerName,
                    subtitle: selectedRouteOrder.deliveryAddress,
                    kind: 'destination',
                  },
                ]}
                routes={[
                  ...(routeResult.alternative
                    ? [
                        {
                          coordinates: routeResult.alternative.coordinates,
                          color: '#64748B',
                          dashed: true,
                          label: 'Alternative Route',
                        },
                      ]
                    : []),
                  {
                    coordinates: routeResult.recommended.coordinates,
                    color: '#2563EB',
                    label: 'Recommended Balanced Route',
                  },
                ]}
              />
              <p className="text-xs text-slate-600">{routeResult.rationale}</p>
            </div>
          )}
        </div>
      )}

      {/* 4. Smart Charging */}
      {subTab === 'charging' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#102A43]">
                Smart Charging Optimization
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Assigns non-overlapping CCS2/AC slots using CC-CV charge curves (88% efficiency, tapered above 80% SoC).
              </p>
            </div>
            <div className="flex items-end gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Trigger below %</label>
                <input
                  type="number"
                  min={20}
                  max={90}
                  value={chargeThreshold}
                  onChange={(e) => setChargeThreshold(Number(e.target.value))}
                  className="w-20 px-2.5 py-2 border border-slate-300 rounded-lg text-sm font-mono tabular-nums"
                />
              </div>
              <button
                onClick={() => runChargingOpt(false)}
                disabled={busy}
                className="px-4 py-2 border border-slate-300 text-slate-800 text-sm font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                Preview Plan
              </button>
              <button
                onClick={() => runChargingOpt(true)}
                disabled={busy}
                className="px-4 py-2 bg-[#10B981] text-white text-sm font-semibold rounded-lg hover:bg-[#059669] whitespace-nowrap"
              >
                Apply Schedule
              </button>
            </div>
          </div>

          {chargingPlans && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-2.5 pr-4">Vehicle</th>
                    <th className="py-2.5 pr-4">Station &amp; Slot</th>
                    <th className="py-2.5 pr-4">Priority</th>
                    <th className="py-2.5 pr-4 text-right">SoC Target</th>
                    <th className="py-2.5 pr-4 text-right">Energy</th>
                    <th className="py-2.5 text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {chargingPlans.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        All vehicles are above the {chargeThreshold}% SoC charging threshold.
                      </td>
                    </tr>
                  ) : (
                    chargingPlans.map((p, i) => (
                      <tr key={`${p.vehicleCode}-${i}`}>
                        <td className="py-3 pr-4 font-mono font-medium text-[#102A43]">{p.vehicleCode}</td>
                        <td className="py-3 pr-4 text-slate-700">
                          {p.stationName} · {p.slotNumber}
                        </td>
                        <td className={`py-3 pr-4 text-xs font-semibold ${p.priority === 'CRITICAL' ? 'text-red-700' : p.priority === 'HIGH' ? 'text-amber-700' : 'text-slate-600'}`}>
                          {p.priority}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">
                          {p.startBatteryPct}% → {p.targetBatteryPct}%
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">
                          {p.energyRequiredKwh} kWh
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums">
                          {p.estimatedDurationMin} min
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. Dynamic Fleet Re-Optimization */}
      {subTab === 'reopt' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#102A43]">
                Dynamic Fleet Re-Optimization
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Active deliveries are never silently overwritten. Re-optimization generates proposals requiring manager approval and notifies affected drivers.
              </p>
            </div>
            <div className="grid sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">Disruption Scenario</label>
                <select
                  value={triggerEvent}
                  onChange={(e) => setTriggerEvent(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="LOW_BATTERY_DROP">Battery dropped below threshold</option>
                  <option value="VEHICLE_UNAVAILABLE">Vehicle unavailable / breakdown</option>
                  <option value="DELIVERY_DELAY">Delivery delayed</option>
                  <option value="URGENT_ORDER">New urgent order arrived</option>
                  <option value="STATION_OFFLINE">Charging station went offline</option>
                  <option value="BETTER_ROUTE">Better energy route detected</option>
                </select>
              </div>
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1">Context Note (optional)</label>
                <input
                  type="text"
                  value={triggerDetails}
                  onChange={(e) => setTriggerDetails(e.target.value)}
                  placeholder="e.g., EV-007 dropped to 19% near Bugis"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  onClick={runReopt}
                  disabled={busy}
                  className="w-full py-2 bg-[#102A43] text-white text-sm font-semibold rounded-lg hover:bg-[#1b3a57] disabled:opacity-60"
                >
                  {busy ? 'Evaluating...' : 'Run Re-Optimization'}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="font-display text-base font-semibold text-[#102A43] mb-4">
              AI Recommendation Queue ({recommendations.length})
            </h3>
            {recommendations.length === 0 ? (
              <p className="text-sm text-slate-500">No AI recommendations yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {recommendations.map((rec) => (
                  <div key={rec.id} className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[#102A43]">{rec.summary}</div>
                      <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">{rec.rationale}</p>
                      <div className="text-xs text-slate-400 font-mono tabular-nums">
                        {rec.recommendationType} · {rec.status} · {new Date(rec.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {rec.status === 'PENDING_APPROVAL' ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => decideRec(rec.id, 'APPROVE')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#10B981] text-white text-xs font-semibold rounded-lg hover:bg-[#059669]"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                        <button
                          onClick={() => decideRec(rec.id, 'REJECT')}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          rec.status === 'APPROVED' ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {rec.status}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
