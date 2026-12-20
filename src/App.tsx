import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { FleetManagerDashboard } from './pages/FleetManagerDashboard.tsx';
import { DeliveryTeamDashboard } from './pages/DeliveryTeamDashboard.tsx';
import type { AppRole } from './types.ts';

function homeRouteForRole(role: AppRole): string {
  if (role === 'ADMIN') return '/admin';
  if (role === 'FLEET_MANAGER') return '/manager';
  return '/delivery';
}

function ProtectedRoute({
  allowed,
  children,
}: {
  allowed: AppRole[];
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-sm text-slate-600">
        Loading workspace...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  if (!allowed.includes(user.role)) {
    return <Navigate to={homeRouteForRole(user.role)} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/auth"
        element={
          !loading && user ? <Navigate to={homeRouteForRole(user.role)} replace /> : <AuthPage />
        }
      />
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowed={['ADMIN']}>
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager"
        element={
          <ProtectedRoute allowed={['FLEET_MANAGER', 'ADMIN']}>
            <FleetManagerDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/delivery"
        element={
          <ProtectedRoute allowed={['DELIVERY_MEMBER', 'ADMIN']}>
            <DeliveryTeamDashboard />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
