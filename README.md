# VoltSync

AI-Powered Sustainable EV Fleet Scheduling & Energy Optimization Management Platform.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, React Router, Recharts, React Hook Form + Zod, Lucide React, Leaflet + OpenStreetMap
- **Backend**: Express + TypeScript (`server.ts`), WebSockets (`ws` on `/ws`), REST APIs under `/api/*`, role-based access control (RBAC)
- **Database**: Cloud SQL PostgreSQL with Drizzle ORM (17 normalized tables in `src/db/schema.ts`)
- **Authentication**: Firebase Authentication (Google Sign-In via `firebase-admin` cryptographic token verification) + `scrypt`-hashed email/password accounts with HMAC-signed session tokens
- **AI Intelligence Engine** (`src/server/ai-engine.ts`):
  1. **Predictive Energy Estimation**: 18-tree Random Forest regression ensemble trained on physics-informed EV trip records (labeled clearly as simulated training data) with MAE, RMSE, and R² holdout metrics
  2. **Smart Vehicle Allocation**: Constraint-based optimizer enforcing >=15% battery reserve and payload capacity limits with rationale, alternatives, and rejection reasons
  3. **AI Route Optimization**: Live OpenStreetMap/OSRM routing with energy-vs-time balancing and graceful fallback geometry
  4. **Smart Charging Optimization**: CC-CV charging scheduler (88% efficiency, tapered above 80% SoC) with conflict-free slot allocation
  5. **Dynamic Fleet Re-Optimization**: Approval-gated reassignment proposals with live WebSocket notifications

## Demo Accounts

All demo records are stored in PostgreSQL (`src/db/seed.ts`):

- **Admin**: `admin@evsmartflow.ai` / `Admin@1234`
- **Fleet Manager (Downtown Express)**: `manager.downtown@evsmartflow.ai` / `Manager@1234`
- **Fleet Manager (Metro North Hub)**: `manager.north@evsmartflow.ai` / `Manager@1234`
- **Fleet Manager (Harbor Logistics)**: `manager.harbor@evsmartflow.ai` / `Manager@1234`
- **Delivery Team Member**: `driver1@evsmartflow.ai` .. `driver10@evsmartflow.ai` / `Driver@1234`

## Key API Routes

- `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/me`
- `GET/POST/PUT/DELETE /api/vehicles`
- `GET/POST/PUT /api/deliveries`, `PATCH /api/deliveries/:id/status`
- `GET/POST/PUT /api/charging/stations`, `GET/POST /api/charging/schedules`
- `POST /api/ai/predict-energy`, `POST /api/ai/allocate-vehicles`, `POST /api/ai/optimize-route`, `POST /api/ai/optimize-charging`, `POST /api/ai/reoptimize-fleet`
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`
- `GET /api/analytics/admin`, `GET /api/analytics/manager`, `GET /api/analytics/delivery`, `GET /api/reports/csv`
- `POST /api/admin/reset-demo`

## Local Development

```bash
npm install
npm run dev
```

*Note: Runs on port 3000 with Express serving both REST APIs, WebSockets (`/ws`), and Vite middleware.*
