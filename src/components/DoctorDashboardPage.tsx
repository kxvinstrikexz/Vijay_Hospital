import React, { useEffect, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  EyeOff,
  Loader2,
  LogOut,
  AlertCircle,
  Globe,
  X,
} from 'lucide-react';
import { Logo } from './Logo';
import {
  AuthSession,
  AvailabilityStatus,
  DoctorAvailability,
  fetchDoctorAvailability,
  logoutDoctor,
  updateDoctorAvailability,
} from '../lib/availabilityApi';
import {
  buildIstIso,
  formatIstTime12h,
  getIstDayOffset,
  getNextDefaultIstSlot,
  hhmmTo12Parts,
  isFutureTimestamp,
  parts12ToHhmm,
  toIstTimeInputValue,
} from '../lib/istTime';

const EASE_REFINED = [0.22, 1, 0.36, 1] as const;

interface DoctorDashboardPageProps {
  session: AuthSession;
  onLoggedOut: () => void;
  onBackHome: () => void;
}

interface StatusOption {
  value: AvailabilityStatus;
  label: string;
  publicPreview: string;
  description: string;
  dotColor: string;
  activeBorder: string;
  activeBg: string;
  activeText: string;
}

const STATUS_OPTIONS: StatusOption[] = [
  {
    value: 'ACTIVE',
    label: 'Active',
    publicPreview: 'Public website displays "Doctor Available" in green',
    description: 'Mark yourself as available for consultations.',
    dotColor: 'bg-emerald-600',
    activeBorder: 'border-emerald-600',
    activeBg: 'bg-emerald-50/90',
    activeText: 'text-emerald-900',
  },
  {
    value: 'INACTIVE',
    label: 'Inactive',
    publicPreview: 'Displays "Doctor Unavailable" or expected time if set',
    description: 'Mark yourself as temporarily unavailable.',
    dotColor: 'bg-red-600',
    activeBorder: 'border-red-600',
    activeBg: 'bg-red-50/90',
    activeText: 'text-red-900',
  },
  {
    value: 'OFF',
    label: 'Off',
    publicPreview: 'Public website hides the availability indicator',
    description: 'Completely remove the availability status from public view.',
    dotColor: 'bg-charcoal/50',
    activeBorder: 'border-forest-700',
    activeBg: 'bg-sand/60',
    activeText: 'text-forest-900',
  },
];

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Not yet updated';
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Not yet updated';
    return date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return 'Not yet updated';
  }
}

export const DoctorDashboardPage: React.FC<DoctorDashboardPageProps> = ({
  session,
  onLoggedOut,
  onBackHome,
}) => {
  const [availability, setAvailability] = useState<DoctorAvailability | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  // Expected availability time picker state (IST)
  const initialSlot = getNextDefaultIstSlot();
  const [timeInput, setTimeInput] = useState(initialSlot.hhmm);
  const [dayOffset, setDayOffset] = useState<0 | 1>(initialSlot.dayOffset);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const syncPickerFromState = useCallback((state: DoctorAvailability) => {
    if (state.status === 'INACTIVE' && isFutureTimestamp(state.expectedAvailableAt)) {
      setTimeInput(toIstTimeInputValue(state.expectedAvailableAt));
      const offset = getIstDayOffset(state.expectedAvailableAt);
      setDayOffset(offset === 1 ? 1 : 0);
    } else {
      const nextSlot = getNextDefaultIstSlot();
      setTimeInput(nextSlot.hhmm);
      setDayOffset(nextSlot.dayOffset);
    }
    setTimeError(null);
  }, []);

  const parsedParts = hhmmTo12Parts(timeInput) || { hour12: 6, minute: 30, period: 'PM' as const };
  const update12Part = (patch: Partial<{ hour12: number; minute: number; period: 'AM' | 'PM' }>) => {
    const next = { ...parsedParts, ...patch };
    setTimeInput(parts12ToHhmm(next));
    setTimeError(null);
  };

  const loadCurrent = useCallback(async () => {
    try {
      const current = await fetchDoctorAvailability();
      setAvailability(current);
      syncPickerFromState(current);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load current status.');
    } finally {
      setLoadingInitial(false);
    }
  }, [syncPickerFromState]);

  useEffect(() => {
    void loadCurrent();
  }, [loadCurrent]);

  // Auto-expire saved expected time on dashboard view if it passes
  useEffect(() => {
    if (!availability || availability.status !== 'INACTIVE' || !availability.expectedAvailableAt) {
      return;
    }
    const targetMs = Date.parse(availability.expectedAvailableAt);
    if (Number.isNaN(targetMs)) return;
    const remaining = targetMs - Date.now();
    if (remaining <= 0) {
      setNowMs(Date.now());
      return;
    }
    const delay = Math.min(remaining + 50, 2147483647);
    const timer = window.setTimeout(() => setNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [availability]);

  // Clear subtle success banner after 3.5 seconds
  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  const handleStatusChange = async (nextStatus: AvailabilityStatus) => {
    if (pendingAction || !availability || availability.status === nextStatus) return;

    const previousState = availability;
    setError(null);
    setTimeError(null);
    setSuccessMessage(null);
    setPendingAction(nextStatus);

    try {
      // ACTIVE and OFF automatically clear any scheduled expected availability time.
      const confirmed = await updateDoctorAvailability(nextStatus, null);
      setAvailability(confirmed);
      setNowMs(Date.now());
      syncPickerFromState(confirmed);

      const label =
        nextStatus === 'ACTIVE'
          ? 'Active — Visitors now see "Doctor Available".'
          : nextStatus === 'INACTIVE'
          ? 'Inactive — Visitors now see "Doctor Unavailable". You can optionally set an expected availability time below.'
          : 'Off — Availability indicator is now hidden from visitors.';
      setSuccessMessage(`Status updated to ${label}`);
    } catch (err) {
      setAvailability(previousState);
      const httpStatus = (err as Error & { status?: number }).status;
      if (httpStatus === 401) {
        onLoggedOut();
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save availability change. Previous status has been restored.'
      );
    } finally {
      setPendingAction(null);
    }
  };

  const handleSaveExpectedTime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingAction || !availability || availability.status !== 'INACTIVE') return;

    setError(null);
    setTimeError(null);
    setSuccessMessage(null);

    if (!timeInput) {
      setTimeError('Please select a time or click "Clear Time".');
      return;
    }

    const iso = buildIstIso(dayOffset, timeInput);
    if (!iso || !isFutureTimestamp(iso)) {
      setTimeError(
        dayOffset === 0
          ? 'Selected time has already passed today (IST). Choose a later time or switch to Tomorrow.'
          : 'Please select a valid future time.'
      );
      return;
    }

    const previousState = availability;
    setPendingAction('SAVE_TIME');

    try {
      const confirmed = await updateDoctorAvailability('INACTIVE', iso);
      setAvailability(confirmed);
      setNowMs(Date.now());
      syncPickerFromState(confirmed);
      const formatted = formatIstTime12h(confirmed.expectedAvailableAt);
      setSuccessMessage(`Expected availability time saved. Visitors now see "Doctor available at ${formatted}".`);
    } catch (err) {
      setAvailability(previousState);
      const httpStatus = (err as Error & { status?: number }).status;
      if (httpStatus === 401) {
        onLoggedOut();
        return;
      }
      setTimeError(err instanceof Error ? err.message : 'Failed to save expected availability time.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleClearExpectedTime = async () => {
    if (pendingAction || !availability || availability.status !== 'INACTIVE') return;

    const previousState = availability;
    setError(null);
    setTimeError(null);
    setSuccessMessage(null);
    setPendingAction('CLEAR_TIME');

    try {
      const confirmed = await updateDoctorAvailability('INACTIVE', null);
      setAvailability(confirmed);
      setNowMs(Date.now());
      syncPickerFromState(confirmed);
      setSuccessMessage('Expected availability time cleared. Visitors now see "Doctor Unavailable".');
    } catch (err) {
      setAvailability(previousState);
      const httpStatus = (err as Error & { status?: number }).status;
      if (httpStatus === 401) {
        onLoggedOut();
        return;
      }
      setTimeError(err instanceof Error ? err.message : 'Failed to clear expected availability time.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logoutDoctor();
    } finally {
      onLoggedOut();
    }
  };

  const currentStatus = availability?.status ?? 'OFF';
  const isAvailable = currentStatus === 'ACTIVE';
  const isInactive = currentStatus === 'INACTIVE';
  const isOff = currentStatus === 'OFF';

  const savedExpectedAt =
    isInactive && isFutureTimestamp(availability?.expectedAvailableAt, nowMs)
      ? availability?.expectedAvailableAt ?? null
      : null;
  const savedExpectedLabel = formatIstTime12h(savedExpectedAt);
  const savedExpectedOffset = getIstDayOffset(savedExpectedAt);

  const previewIso = timeInput ? buildIstIso(dayOffset, timeInput) : null;
  const previewIsValidFuture = isFutureTimestamp(previewIso, nowMs);
  const previewLabel = previewIsValidFuture ? formatIstTime12h(previewIso) : '';

  return (
    <div className="min-h-screen bg-ivory text-charcoal flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-sand bg-ivory/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="text-left focus:outline-none shrink-0"
            aria-label="Go to Vijay Hospital public website"
          >
            <Logo />
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-sans font-medium text-forest-700 hover:text-forest-900 px-3 py-1.5 rounded-full border border-forest-700/15 bg-sand/50 hover:bg-sand transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">View Website</span>
              <span className="sm:hidden">Site</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-sans font-medium text-ivory bg-forest-700 hover:bg-forest-800 px-3.5 py-1.5 rounded-full shadow-sm transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {loggingOut ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <LogOut className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-grow max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-8">
        {/* Heading & Welcome */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE_REFINED }}
          className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-sand"
        >
          <div>
            <span className="font-mono text-[11px] uppercase tracking-widest text-copper font-semibold block mb-1.5">
              Consultation Management
            </span>
            <h1 className="font-serif text-4xl sm:text-5xl text-forest-900 font-medium leading-tight">
              Doctor Portal
            </h1>
            <p className="font-sans text-sm sm:text-base text-charcoal/75 mt-1.5 font-light">
              Welcome back, <span className="font-medium text-forest-900">{session.userId}</span>. Control the live availability status shown on the public website.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 text-xs font-mono text-charcoal/60 bg-sand/40 px-3 py-1.5 rounded-full border border-sand self-start sm:self-auto whitespace-nowrap">
            <Globe className="w-3.5 h-3.5 text-forest-700 shrink-0" />
            <span>Live sync enabled • IST</span>
          </div>
        </motion.div>

        {/* Current Status Card */}
        {loadingInitial ? (
          <div className="rounded-3xl border border-sand bg-ivory-light p-10 flex items-center justify-center gap-3 text-charcoal/60 font-sans text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-forest-700" />
            <span>Loading current availability…</span>
          </div>
        ) : (
          <motion.div
            animate={{
              borderColor: isAvailable
                ? 'rgba(22, 163, 74, 0.32)'
                : isInactive
                ? savedExpectedAt
                  ? 'rgba(217, 119, 6, 0.36)'
                  : 'rgba(220, 38, 38, 0.32)'
                : 'rgba(229, 220, 203, 1)',
              backgroundColor: isAvailable
                ? 'rgba(240, 253, 244, 0.7)'
                : isInactive
                ? savedExpectedAt
                  ? 'rgba(255, 251, 235, 0.8)'
                  : 'rgba(254, 242, 242, 0.7)'
                : 'rgba(250, 248, 244, 1)',
            }}
            transition={{ duration: 0.38, ease: EASE_REFINED }}
            className="rounded-3xl border p-6 sm:p-8 editorial-shadow"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div className="flex items-center gap-4 sm:gap-5">
                <div className="w-14 h-14 rounded-2xl bg-ivory border border-sand flex items-center justify-center shadow-sm shrink-0">
                  {isOff ? (
                    <EyeOff className="w-6 h-6 text-charcoal/50" />
                  ) : (
                    <motion.span
                      animate={{
                        backgroundColor: isAvailable
                          ? '#16a34a'
                          : savedExpectedAt
                          ? '#d97706'
                          : '#dc2626',
                        boxShadow: isAvailable
                          ? '0 0 0 8px rgba(22, 163, 74, 0.16)'
                          : savedExpectedAt
                          ? '0 0 0 8px rgba(217, 119, 6, 0.16)'
                          : '0 0 0 8px rgba(220, 38, 38, 0.16)',
                      }}
                      transition={{ duration: 0.38, ease: EASE_REFINED }}
                      className="w-4 h-4 rounded-full block"
                    />
                  )}
                </div>

                <div>
                  <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-charcoal/60 block mb-1">
                    Current Status
                  </span>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.h2
                      key={currentStatus}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.3, ease: EASE_REFINED }}
                      className={`font-serif text-3xl sm:text-4xl font-semibold leading-none ${
                        isAvailable
                          ? 'text-emerald-800'
                          : isInactive
                          ? savedExpectedAt
                            ? 'text-amber-900'
                            : 'text-red-800'
                          : 'text-forest-900'
                      }`}
                    >
                      {isAvailable
                        ? 'Active — Available'
                        : isInactive
                        ? 'Inactive — Unavailable'
                        : 'Off — Hidden'}
                    </motion.h2>
                  </AnimatePresence>

                  {savedExpectedAt ? (
                    <p className="font-sans text-xs sm:text-sm text-amber-900/90 mt-2 font-medium">
                      Expected Availability Time: {savedExpectedLabel}
                      {savedExpectedOffset === 1 ? ' (Tomorrow, IST)' : ' (Today, IST)'}
                    </p>
                  ) : (
                    <p className="font-sans text-xs sm:text-sm text-charcoal/70 mt-2">
                      {isAvailable
                        ? 'Public visitors currently see "Doctor Available" in green.'
                        : isInactive
                        ? 'Public visitors currently see "Doctor Unavailable" in red.'
                        : 'The availability indicator is completely hidden from public visitors.'}
                    </p>
                  )}
                </div>
              </div>

              <div className="sm:text-right border-t sm:border-t-0 pt-4 sm:pt-0 border-sand/70 shrink-0">
                <span className="font-mono text-[10px] uppercase tracking-widest text-charcoal/50 flex sm:justify-end items-center gap-1.5 mb-1">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Last Updated</span>
                </span>
                <p className="font-mono text-xs sm:text-sm font-medium text-forest-900">
                  {formatDateTime(availability?.updatedAt ?? null)}
                </p>
                {availability?.updatedBy && (
                  <p className="font-sans text-[11px] text-charcoal/55 mt-0.5">
                    By {availability.updatedBy}
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {/* Feedback Banners */}
        <AnimatePresence>
          {error && (
            <motion.div
              key="dashboard-error"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.28, ease: EASE_REFINED }}
              role="alert"
              className="flex items-start gap-3 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-sans"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </motion.div>
          )}

          {successMessage && (
            <motion.div
              key="dashboard-success"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.28, ease: EASE_REFINED }}
              role="status"
              className="flex items-start gap-3 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-sans"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMessage}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Three Availability Controls */}
        <section aria-labelledby="availability-controls-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3
              id="availability-controls-heading"
              className="font-mono text-xs uppercase tracking-widest text-forest-800 font-semibold"
            >
              Set Availability Status
            </h3>
            {pendingAction && (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-forest-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Saving update…</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {STATUS_OPTIONS.map((option) => {
              const isSelected = currentStatus === option.value;
              const isSavingThis = pendingAction === option.value;
              const isDisabled = Boolean(pendingAction) || loadingInitial;

              return (
                <motion.button
                  key={option.value}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => handleStatusChange(option.value)}
                  whileHover={!isDisabled && !isSelected ? { y: -2 } : undefined}
                  whileTap={!isDisabled ? { scale: 0.985 } : undefined}
                  transition={{ duration: 0.2, ease: EASE_REFINED }}
                  aria-pressed={isSelected}
                  className={`relative text-left p-5 sm:p-6 rounded-2xl border-2 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-forest-700/30 disabled:cursor-not-allowed ${
                    isSelected
                      ? `${option.activeBorder} ${option.activeBg} shadow-md`
                      : 'border-sand bg-ivory-light hover:border-forest-700/40 hover:bg-sand/25'
                  } ${isDisabled && !isSavingThis && !isSelected ? 'opacity-65' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5">
                      {isSavingThis ? (
                        <Loader2 className="w-4 h-4 animate-spin text-forest-700 shrink-0" />
                      ) : (
                        <span className={`w-3.5 h-3.5 rounded-full shrink-0 ${option.dotColor}`} />
                      )}
                      <span
                        className={`font-serif text-2xl font-semibold ${
                          isSelected ? option.activeText : 'text-forest-900'
                        }`}
                      >
                        {option.label}
                      </span>
                    </div>

                    {isSelected && (
                      <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-ivory border border-sand text-forest-800 font-semibold">
                        Current
                      </span>
                    )}
                  </div>

                  <p className="font-sans text-xs sm:text-sm text-charcoal/80 leading-relaxed">
                    {option.description}
                  </p>
                  <p className="font-mono text-[10px] sm:text-[11px] text-charcoal/55 mt-3 pt-3 border-t border-sand/60">
                    {option.publicPreview}
                  </p>
                </motion.button>
              );
            })}
          </div>
        </section>

        {/* Optional Expected Availability Time Picker (shown only when INACTIVE) */}
        <AnimatePresence initial={false}>
          {!loadingInitial && isInactive && (
            <motion.section
              key="expected-availability-panel"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.38, ease: EASE_REFINED }}
              className="overflow-hidden"
            >
              <form
                onSubmit={handleSaveExpectedTime}
                className="rounded-2xl border border-sand bg-ivory-light p-6 sm:p-7 space-y-5 shadow-sm"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="expected-availability-time"
                      className="font-mono text-xs uppercase tracking-widest text-forest-800 font-semibold block"
                    >
                      Expected Availability Time
                    </label>
                    <p className="font-sans text-xs sm:text-sm text-charcoal/70 mt-1 font-light">
                      Optional. Let visitors know when you expect to be available next (Asia/Kolkata • IST). You will remain Inactive until you manually switch to Active.
                    </p>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-sand/60 border border-sand text-forest-800 self-start sm:self-auto whitespace-nowrap">
                    Optional
                  </span>
                </div>

                {timeError && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25 }}
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-sans"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{timeError}</span>
                  </motion.div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                  {/* Today / Tomorrow Toggle */}
                  <div className="space-y-1.5">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-charcoal/60 block">
                      Day (IST)
                    </span>
                    <div className="inline-flex p-1 rounded-xl bg-sand/50 border border-sand">
                      {([
                        { offset: 0 as const, label: 'Today' },
                        { offset: 1 as const, label: 'Tomorrow' },
                      ]).map((item) => (
                        <button
                          key={item.offset}
                          type="button"
                          disabled={Boolean(pendingAction)}
                          onClick={() => {
                            setDayOffset(item.offset);
                            setTimeError(null);
                          }}
                          className={`px-3.5 py-2 rounded-lg text-xs font-mono font-medium transition-colors ${
                            dayOffset === item.offset
                              ? 'bg-forest-700 text-ivory shadow-sm'
                              : 'text-charcoal/70 hover:text-forest-900'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Reliable 12-Hour Time Picker (Hour / Minute / AM-PM, IST) */}
                  <div className="space-y-1.5 flex-1">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-charcoal/60 block">
                      Time (IST)
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        id="expected-availability-time"
                        aria-label="Hour"
                        value={parsedParts.hour12}
                        disabled={Boolean(pendingAction)}
                        onChange={(e) => update12Part({ hour12: Number(e.target.value) })}
                        className="px-3 py-2.5 rounded-xl bg-ivory border border-sand text-charcoal text-sm font-mono focus:outline-none focus:ring-2 focus:ring-forest-700/25 focus:border-forest-700 transition-all disabled:opacity-60 cursor-pointer"
                      >
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                          <option key={h} value={h}>
                            {String(h).padStart(2, '0')}
                          </option>
                        ))}
                      </select>

                      <span className="font-mono text-sm text-charcoal/60 font-semibold">:</span>

                      <select
                        aria-label="Minute"
                        value={parsedParts.minute}
                        disabled={Boolean(pendingAction)}
                        onChange={(e) => update12Part({ minute: Number(e.target.value) })}
                        className="px-3 py-2.5 rounded-xl bg-ivory border border-sand text-charcoal text-sm font-mono focus:outline-none focus:ring-2 focus:ring-forest-700/25 focus:border-forest-700 transition-all disabled:opacity-60 cursor-pointer"
                      >
                        {Array.from({ length: 60 }, (_, m) => m).map((m) => (
                          <option key={m} value={m}>
                            {String(m).padStart(2, '0')}
                          </option>
                        ))}
                      </select>

                      <div className="inline-flex p-1 rounded-xl bg-sand/50 border border-sand">
                        {(['AM', 'PM'] as const).map((period) => (
                          <button
                            key={period}
                            type="button"
                            disabled={Boolean(pendingAction)}
                            onClick={() => update12Part({ period })}
                            className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer ${
                              parsedParts.period === period
                                ? 'bg-forest-700 text-ivory shadow-sm'
                                : 'text-charcoal/70 hover:text-forest-900'
                            }`}
                          >
                            {period}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="submit"
                      disabled={Boolean(pendingAction)}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-forest-700 hover:bg-forest-800 text-ivory text-xs sm:text-sm font-sans font-medium shadow-sm transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {pendingAction === 'SAVE_TIME' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Saving…</span>
                        </>
                      ) : (
                        <span>{savedExpectedAt ? 'Update Time' : 'Save Time'}</span>
                      )}
                    </button>

                    {savedExpectedAt && (
                      <button
                        type="button"
                        disabled={Boolean(pendingAction)}
                        onClick={handleClearExpectedTime}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-sand/60 hover:bg-sand border border-forest-700/15 text-forest-800 text-xs sm:text-sm font-sans font-medium transition-colors disabled:opacity-55 whitespace-nowrap"
                      >
                        {pendingAction === 'CLEAR_TIME' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <X className="w-3.5 h-3.5" />
                        )}
                        <span>Clear Time</span>
                      </button>
                    )}
                  </div>
                </div>

                {previewLabel && (
                  <p className="text-xs font-mono text-amber-900 bg-amber-50/80 border border-amber-200/80 rounded-xl px-3.5 py-2 inline-flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-600 shrink-0" />
                    <span>
                      Preview on homepage: <strong>Doctor available at {previewLabel}</strong>
                      {dayOffset === 1 ? ' (Tomorrow)' : ''}
                    </span>
                  </p>
                )}
              </form>
            </motion.section>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
};
