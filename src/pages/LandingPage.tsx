import { Link } from 'react-router-dom';
import { ArrowRight, BatteryCharging, Map, Cpu, RefreshCw, ShieldCheck, Truck } from 'lucide-react';

const HERO_IMG = '/src/assets/images/hero_ev_fleet_hub_1797670088152.jpg';
const CHARGING_IMG = '/src/assets/images/ev_charging_station_1797670087208.jpg';
const ROUTE_IMG = '/src/assets/images/ev_route_logistics_1797670090117.jpg';

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="font-display text-lg font-bold tracking-tight text-[#102A43] whitespace-nowrap shrink-0"
          >
            VoltSync
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#platform" className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0">
              Platform
            </a>
            <a href="#intelligence" className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0">
              Intelligence
            </a>
            <a href="#roles" className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0">
              Dashboards
            </a>
            <a href="#impact" className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0">
              Impact
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <Link
              to="/auth"
              className="px-4 py-2 text-sm font-medium text-white bg-[#102A43] rounded-lg hover:bg-[#1b3a57] transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Split Section */}
      <section className="max-w-7xl mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
        <div className="grid lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-center">
            <p className="text-xs font-semibold tracking-wider text-[#2563EB] uppercase mb-3">
              Electric Fleet Logistics Platform
            </p>
            <h1 className="font-display text-4xl lg:text-5xl font-bold text-[#102A43] leading-[1.1] tracking-tight [text-wrap:balance]">
              Schedule every EV delivery on real battery and route intelligence
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-xl">
              VoltSync predicts per-trip kWh consumption, assigns the right electric van under payload and reserve constraints, optimizes OpenStreetMap corridors, and coordinates conflict-free charging slots across every depot.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/auth"
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8] transition-colors whitespace-nowrap shrink-0"
              >
                Open Fleet Platform
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#roles"
                className="text-sm font-medium text-[#102A43] hover:text-[#2563EB] transition-colors whitespace-nowrap"
              >
                Explore role dashboards
              </a>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="w-full h-full min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden bg-[#102A43] border border-slate-200 relative">
              <img
                src={HERO_IMG}
                alt="Modern electric commercial delivery fleet depot under a solar charging canopy at dawn"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* Full-Width Quantitative Strip */}
        <div
          id="impact"
          className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-8"
        >
          <div>
            <div className="font-mono text-3xl font-semibold text-[#102A43] tabular-nums">14.2%</div>
            <div className="text-sm text-slate-600 mt-1">Model-estimated route energy reduction per dispatch cycle</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-semibold text-[#102A43] tabular-nums">15%</div>
            <div className="text-sm text-slate-600 mt-1">Hard battery safety reserve enforced on every allocation</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-semibold text-[#102A43] tabular-nums">88%</div>
            <div className="text-sm text-slate-600 mt-1">CC-CV charging conversion efficiency modeled per slot</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-semibold text-[#102A43] tabular-nums">3 Roles</div>
            <div className="text-sm text-slate-600 mt-1">Isolated Admin, Fleet Manager, and Driver workspaces</div>
          </div>
        </div>
      </section>

      {/* Capabilities / Intelligence Engine */}
      <section id="intelligence" className="bg-white border-y border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold text-[#102A43] tracking-tight">
              Four core optimization engines connected to PostgreSQL
            </h2>
            <p className="mt-3 text-slate-600 text-base leading-relaxed">
              Every recommendation is computed from live fleet state, vehicle specifications, payload weights, and charging station slot availability.
            </p>
          </div>

          <div className="mt-12 grid lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-6 grid sm:grid-cols-2 gap-6">
              <div className="p-6 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                <Cpu className="w-5 h-5 text-[#2563EB] mb-3" />
                <h3 className="font-display text-lg font-semibold text-[#102A43]">
                  01. Predictive Energy Estimation
                </h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Random Forest regression ensemble trained on physics-informed EV trip data forecasts kWh draw, remaining SoC, range, and holdout MAE/RMSE metrics.
                </p>
              </div>
              <div className="p-6 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                <Truck className="w-5 h-5 text-[#10B981] mb-3" />
                <h3 className="font-display text-lg font-semibold text-[#102A43]">
                  02. Smart Vehicle Allocation
                </h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Multi-objective solver balances energy cost, deadhead distance, priority deadlines, and payload limits while rejecting low-reserve vehicles.
                </p>
              </div>
              <div className="p-6 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                <Map className="w-5 h-5 text-[#2563EB] mb-3" />
                <h3 className="font-display text-lg font-semibold text-[#102A43]">
                  03. OSRM Route Optimization
                </h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Compares live OpenStreetMap corridors on distance, ETA, and estimated kWh consumption so fleets pick balanced energy-saving paths.
                </p>
              </div>
              <div className="p-6 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                <BatteryCharging className="w-5 h-5 text-[#10B981] mb-3" />
                <h3 className="font-display text-lg font-semibold text-[#102A43]">
                  04. Charging Slot Scheduling
                </h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  Conflict-free CC-CV charger scheduling prioritizes critical low-SoC vehicles ahead of upcoming dispatches with zero double-booking.
                </p>
              </div>
            </div>

            <div className="lg:col-span-6 grid sm:grid-cols-2 gap-6">
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-[#102A43] min-h-[260px]">
                <img
                  src={CHARGING_IMG}
                  alt="Electric delivery vans charging at a DC fast charging hub"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-[#102A43] min-h-[260px]">
                <img
                  src={ROUTE_IMG}
                  alt="Aerial twilight view of sustainable city highway corridors and harbor logistics hub"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Role-Based Architecture */}
      <section id="roles" className="max-w-7xl mx-auto px-6 py-20">
        <div id="platform" className="max-w-2xl">
          <h2 className="font-display text-3xl font-bold text-[#102A43] tracking-tight">
            Three strictly isolated operational dashboards
          </h2>
          <p className="mt-3 text-slate-600 text-base">
            Permissions are verified on the backend API and WebSocket channels for every account.
          </p>
        </div>

        <div className="mt-10 grid md:grid-cols-3 gap-6">
          <div className="p-7 rounded-xl bg-white border border-slate-200 flex flex-col">
            <ShieldCheck className="w-5 h-5 text-[#102A43] mb-4" />
            <h3 className="font-display text-xl font-semibold text-[#102A43]">Admin Console</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed flex-1">
              Manage all EV assets, fleet managers, delivery members, charging hubs, system audit logs, CSV reports, and demo database resets.
            </p>
            <Link
              to="/auth?role=admin"
              className="mt-6 text-sm font-semibold text-[#2563EB] hover:text-[#1d4ed8] inline-flex items-center gap-1.5"
            >
              Sign in as Admin
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="p-7 rounded-xl bg-white border border-slate-200 flex flex-col">
            <RefreshCw className="w-5 h-5 text-[#2563EB] mb-4" />
            <h3 className="font-display text-xl font-semibold text-[#102A43]">Fleet Manager</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed flex-1">
              Scoped strictly to one regional fleet. Create delivery orders, run AI vehicle assignments, approve dynamic re-optimization proposals, and monitor drivers.
            </p>
            <Link
              to="/auth?role=manager"
              className="mt-6 text-sm font-semibold text-[#2563EB] hover:text-[#1d4ed8] inline-flex items-center gap-1.5"
            >
              Sign in as Fleet Manager
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="p-7 rounded-xl bg-white border border-slate-200 flex flex-col">
            <Truck className="w-5 h-5 text-[#10B981] mb-4" />
            <h3 className="font-display text-xl font-semibold text-[#102A43]">Delivery Team</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed flex-1">
              Mobile-first workspace showing only personal assigned orders, live optimized route maps, vehicle SoC, nearby chargers, and issue reporting.
            </p>
            <Link
              to="/auth?role=driver"
              className="mt-6 text-sm font-semibold text-[#2563EB] hover:text-[#1d4ed8] inline-flex items-center gap-1.5"
            >
              Sign in as Driver
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-8">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span className="font-medium text-[#102A43]">VoltSync</span>
          <span>Sustainable EV Fleet Scheduling · OpenStreetMap &amp; OSRM · PostgreSQL</span>
        </div>
      </footer>
    </div>
  );
}
