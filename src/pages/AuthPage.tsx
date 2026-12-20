import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Zap, ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { SessionUser } from '../types.ts';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required'),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  phone: z.string().optional(),
  licenseNumber: z.string().optional(),
});

type Mode = 'login' | 'register' | 'forgot' | 'reset';

function dashboardForRole(role: SessionUser['role']): string {
  switch (role) {
    case 'ADMIN':
      return '/admin';
    case 'FLEET_MANAGER':
      return '/manager';
    default:
      return '/delivery';
  }
}

export function AuthPage() {
  const { loginWithEmail, registerDriver, loginWithGooglePopup } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('login');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [demoToken, setDemoToken] = useState<string | null>(null);
  const [resetEmail, setResetEmail] = useState('');
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loginForm = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const regForm = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: { fullName: '', email: '', password: '', phone: '', licenseNumber: '' },
  });

  const onLogin = async (values: z.infer<typeof loginSchema>) => {
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const user = await loginWithEmail(values.email, values.password);
      navigate(dashboardForRole(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  const onRegister = async (values: z.infer<typeof registerSchema>) => {
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const { user, demoVerificationToken } = await registerDriver(values);
      if (demoVerificationToken) {
        setDemoToken(demoVerificationToken);
      }
      navigate(dashboardForRole(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const onGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const user = await loginWithGooglePopup();
      navigate(dashboardForRole(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const onForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      setSuccess(data.message);
      if (data.demoResetToken) {
        setDemoToken(data.demoResetToken);
        setResetTokenInput(data.demoResetToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request reset');
    } finally {
      setSubmitting(false);
    }
  };

  const onResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetTokenInput, newPassword: resetNewPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      setSuccess(data.message);
      setMode('login');
      setDemoToken(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setSubmitting(false);
    }
  };

  const quickFill = (email: string, password: string) => {
    setMode('login');
    setError(null);
    loginForm.setValue('email', email);
    loginForm.setValue('password', password);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 px-6 flex items-center justify-between border-b border-slate-200 bg-white">
        <Link to="/" className="flex items-center gap-2 font-display font-bold text-[#102A43]">
          <Zap className="w-5 h-5 text-[#10B981]" />
          VoltSync
        </Link>
        <Link to="/" className="text-sm text-slate-600 hover:text-[#102A43] flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" />
          Back to overview
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-8 items-start">
          {/* Left Auth Card */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login' ? 'bg-white text-[#102A43] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register' ? 'bg-white text-[#102A43] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Driver Sign Up
              </button>
            </div>

            {error && (
              <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div className="mb-5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <div>{success}</div>
                  {demoToken && mode === 'forgot' && (
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="mt-2 font-semibold underline text-emerald-900"
                    >
                      Proceed to Reset Password with generated token
                    </button>
                  )}
                </div>
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#102A43]">Sign in to your account</h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Access is automatically routed to your Admin, Fleet Manager, or Delivery workspace.
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    {...loginForm.register('email')}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:border-[#2563EB] focus:outline-none"
                    placeholder="name@evsmartflow.ai"
                  />
                  {loginForm.formState.errors.email && (
                    <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.email.message}</p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-sm font-medium text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => setMode('forgot')}
                      className="text-xs font-medium text-[#2563EB] hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <input
                    type="password"
                    {...loginForm.register('password')}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:border-[#2563EB] focus:outline-none"
                    placeholder="Enter password"
                  />
                  {loginForm.formState.errors.password && (
                    <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.password.message}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 bg-[#102A43] text-white text-sm font-semibold rounded-lg hover:bg-[#1b3a57] disabled:opacity-60 transition-colors"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>

                <div className="relative py-2 flex items-center">
                  <div className="flex-1 border-t border-slate-200" />
                  <span className="px-3 text-xs text-slate-400">or continue with</span>
                  <div className="flex-1 border-t border-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={onGoogle}
                  disabled={submitting}
                  className="w-full py-2.5 bg-white border border-slate-300 text-slate-800 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors"
                >
                  Continue with Google (Firebase Auth)
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={regForm.handleSubmit(onRegister)} className="space-y-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#102A43]">Create delivery member account</h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Public sign-up creates a Delivery Team account only. Admin and Fleet Manager accounts are provisioned by administrators.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Full Name</label>
                    <input
                      type="text"
                      {...regForm.register('fullName')}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                      placeholder="Jordan Lee"
                    />
                    {regForm.formState.errors.fullName && (
                      <p className="text-xs text-red-600 mt-1">{regForm.formState.errors.fullName.message}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Driver License No.</label>
                    <input
                      type="text"
                      {...regForm.register('licenseNumber')}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                      placeholder="SG-DL-9021"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    {...regForm.register('email')}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                    placeholder="driver@company.com"
                  />
                  {regForm.formState.errors.email && (
                    <p className="text-xs text-red-600 mt-1">{regForm.formState.errors.email.message}</p>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Password</label>
                    <input
                      type="password"
                      {...regForm.register('password')}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                      placeholder="Min 8 characters"
                    />
                    {regForm.formState.errors.password && (
                      <p className="text-xs text-red-600 mt-1">{regForm.formState.errors.password.message}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Phone (optional)</label>
                    <input
                      type="text"
                      {...regForm.register('phone')}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                      placeholder="+65 9800 0000"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8] disabled:opacity-60 transition-colors"
                >
                  {submitting ? 'Creating account...' : 'Create Delivery Account'}
                </button>
              </form>
            )}

            {mode === 'forgot' && (
              <form onSubmit={onForgot} className="space-y-4">
                <h1 className="font-display text-2xl font-bold text-[#102A43]">Reset your password</h1>
                <p className="text-sm text-slate-500">
                  Enter your account email to generate a secure time-limited reset token.
                </p>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                  placeholder="name@evsmartflow.ai"
                />
                <div className="flex gap-3">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2.5 bg-[#102A43] text-white text-sm font-semibold rounded-lg hover:bg-[#1b3a57]"
                  >
                    Generate Reset Token
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="px-4 py-2.5 text-sm text-slate-600 hover:text-slate-900"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={onResetPassword} className="space-y-4">
                <h1 className="font-display text-2xl font-bold text-[#102A43]">Set new password</h1>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Reset Token</label>
                  <input
                    type="text"
                    required
                    value={resetTokenInput}
                    onChange={(e) => setResetTokenInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 bg-[#2563EB] text-white text-sm font-semibold rounded-lg hover:bg-[#1d4ed8]"
                >
                  Update Password
                </button>
              </form>
            )}
          </div>

          {/* Right Demo Credentials Panel */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-lg font-semibold text-[#102A43]">Demo Mode Accounts</h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Backed by PostgreSQL with scrypt-hashed credentials. Click any role below to autofill sign-in credentials and inspect isolated permissions.
            </p>

            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => quickFill('admin@evsmartflow.ai', 'Admin@1234')}
                className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-[#2563EB] hover:bg-blue-50/40 transition-colors"
              >
                <div className="text-sm font-semibold text-[#102A43]">Platform Admin</div>
                <div className="text-xs font-mono text-slate-600 mt-0.5">admin@evsmartflow.ai · Admin@1234</div>
                <div className="text-xs text-slate-500 mt-1">All 3 fleets, 10 EVs, stations, users, audit logs</div>
              </button>

              <button
                type="button"
                onClick={() => quickFill('manager.downtown@evsmartflow.ai', 'Manager@1234')}
                className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-[#2563EB] hover:bg-blue-50/40 transition-colors"
              >
                <div className="text-sm font-semibold text-[#102A43]">Fleet Manager — Downtown Express</div>
                <div className="text-xs font-mono text-slate-600 mt-0.5">manager.downtown@evsmartflow.ai · Manager@1234</div>
                <div className="text-xs text-slate-500 mt-1">Scoped orders, AI assignment &amp; pending re-optimization</div>
              </button>

              <button
                type="button"
                onClick={() => quickFill('manager.north@evsmartflow.ai', 'Manager@1234')}
                className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-[#2563EB] hover:bg-blue-50/40 transition-colors"
              >
                <div className="text-sm font-semibold text-[#102A43]">Fleet Manager — Metro North Hub</div>
                <div className="text-xs font-mono text-slate-600 mt-0.5">manager.north@evsmartflow.ai · Manager@1234</div>
                <div className="text-xs text-slate-500 mt-1">Woodlands depot EVs, charging schedule &amp; North team</div>
              </button>

              <button
                type="button"
                onClick={() => quickFill('driver1@evsmartflow.ai', 'Driver@1234')}
                className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-[#10B981] hover:bg-emerald-50/40 transition-colors"
              >
                <div className="text-sm font-semibold text-[#102A43]">Delivery Member — Arjun Mehta</div>
                <div className="text-xs font-mono text-slate-600 mt-0.5">driver1@evsmartflow.ai · Driver@1234</div>
                <div className="text-xs text-slate-500 mt-1">Personal orders, EV-001 (88% SoC), OSRM route map</div>
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
