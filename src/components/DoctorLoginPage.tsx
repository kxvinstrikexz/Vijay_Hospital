import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Eye, EyeOff, Lock, Loader2, ShieldCheck, AlertCircle } from 'lucide-react';
import { Logo } from './Logo';
import { AuthSession, loginDoctor } from '../lib/availabilityApi';

const REMEMBER_USER_KEY = 'vh_doctor_remembered_user';
const EASE_REFINED = [0.22, 1, 0.36, 1] as const;

interface DoctorLoginPageProps {
  onSuccess: (session: AuthSession) => void;
  onBackHome: () => void;
}

export const DoctorLoginPage: React.FC<DoctorLoginPageProps> = ({
  onSuccess,
  onBackHome,
}) => {
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [rememberUserId, setRememberUserId] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const savedUserId = window.localStorage.getItem(REMEMBER_USER_KEY);
      if (savedUserId) {
        setUserId(savedUserId);
        setRememberUserId(true);
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUser = userId.trim();
    if (!trimmedUser || !password) {
      setError('Please enter both User ID and Password.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const session = await loginDoctor(trimmedUser, password);

      // Only remember User ID (never store password)
      try {
        if (rememberUserId) {
          window.localStorage.setItem(REMEMBER_USER_KEY, trimmedUser);
        } else {
          window.localStorage.removeItem(REMEMBER_USER_KEY);
        }
      } catch {
        // ignore storage errors
      }

      setPassword('');
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-ivory text-charcoal flex flex-col">
      {/* Subtle Top Bar */}
      <header className="border-b border-sand/80 bg-ivory/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="text-left focus:outline-none group"
            aria-label="Back to Vijay Hospital homepage"
          >
            <Logo />
          </button>

          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-sans font-medium text-forest-700 hover:text-forest-900 px-3 py-1.5 rounded-full border border-forest-700/15 bg-sand/50 hover:bg-sand transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span>Back to Website</span>
          </button>
        </div>
      </header>

      {/* Main Centered Login Card */}
      <main className="flex-grow flex items-center justify-center px-4 sm:px-6 py-12 sm:py-16">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: EASE_REFINED }}
          className="w-full max-w-md"
        >
          <div className="rounded-3xl bg-ivory-light border border-sand shadow-xl overflow-hidden">
            {/* Forest Green Accent Header */}
            <div className="bg-forest-900 text-ivory px-6 sm:px-8 py-7 border-b border-forest-800">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-forest-800 border border-sage/20 text-[10px] font-mono uppercase tracking-widest text-sage-light mb-3">
                <Lock className="w-3 h-3 text-copper-light" />
                <span>Authorized Access Only</span>
              </div>
              <h1 className="font-serif text-3xl sm:text-4xl font-semibold leading-tight text-ivory">
                Doctor Portal
              </h1>
              <p className="font-sans text-xs sm:text-sm text-sand/75 mt-1.5 font-light">
                Sign in to manage live consultation availability on the Vijay Hospital website.
              </p>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="px-6 sm:px-8 py-7 space-y-5" noValidate>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-sans"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{error}</span>
                </motion.div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="doctor-user-id"
                  className="block font-mono text-[11px] uppercase tracking-widest text-forest-800 font-medium"
                >
                  User ID
                </label>
                <input
                  id="doctor-user-id"
                  name="userId"
                  type="text"
                  autoComplete="username"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder="Enter User ID"
                  disabled={submitting}
                  className="w-full px-4 py-3 rounded-xl bg-ivory border border-sand text-charcoal placeholder:text-charcoal/40 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-forest-700/25 focus:border-forest-700 transition-all disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="doctor-password"
                  className="block font-mono text-[11px] uppercase tracking-widest text-forest-800 font-medium"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="doctor-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter Password"
                    disabled={submitting}
                    className="w-full px-4 py-3 pr-11 rounded-xl bg-ivory border border-sand text-charcoal placeholder:text-charcoal/40 text-sm font-sans focus:outline-none focus:ring-2 focus:ring-forest-700/25 focus:border-forest-700 transition-all disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-charcoal/50 hover:text-forest-700 transition-colors focus:outline-none"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm font-sans text-charcoal/80 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberUserId}
                    onChange={(e) => setRememberUserId(e.target.checked)}
                    disabled={submitting}
                    className="w-4 h-4 rounded border-sand text-forest-700 accent-forest-700 focus:ring-forest-700/30"
                  />
                  <span>Remember User ID</span>
                </label>
                <span className="text-[11px] font-mono text-charcoal/50">
                  7-day secure session
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-full bg-forest-700 hover:bg-forest-800 active:scale-[0.99] text-ivory text-sm font-sans font-medium shadow-md transition-all disabled:opacity-65 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Signing in…</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4 text-sage-light" />
                    <span>Sign In to Portal</span>
                  </>
                )}
              </button>
            </form>
          </div>

          <p className="text-center text-[11px] font-mono text-charcoal/50 mt-5">
            Vijay Hospital • Protected Clinical Administration
          </p>
        </motion.div>
      </main>
    </div>
  );
};
