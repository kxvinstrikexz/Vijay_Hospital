import React, { useEffect, useState, useCallback } from 'react';
import { MotionConfig } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { AboutSection } from './components/AboutSection';
import { DepartmentsSection } from './components/DepartmentsSection';
import { FacilitiesSection } from './components/FacilitiesSection';
import { ChildFriendlySection } from './components/ChildFriendlySection';
import { GallerySection } from './components/GallerySection';
import { ContactSection } from './components/ContactSection';
import { Footer } from './components/Footer';
import { DoctorLoginPage } from './components/DoctorLoginPage';
import { DoctorDashboardPage } from './components/DoctorDashboardPage';
import { AuthSession, checkAuthSession } from './lib/availabilityApi';

type AppRoute = 'home' | 'login' | 'dashboard';

function resolveRoute(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/doctor/dashboard') return 'dashboard';
  if (normalized === '/doctor-portal' || normalized === '/doctor/login') return 'login';
  return 'home';
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(() => resolveRoute(window.location.pathname));
  const [session, setSession] = useState<AuthSession | null>(null);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(
    () => resolveRoute(window.location.pathname) !== 'home'
  );

  const navigate = useCallback((nextPath: string, replace = false) => {
    if (replace) {
      window.history.replaceState({}, '', nextPath);
    } else if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(resolveRoute(nextPath));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Listen to browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      setRoute(resolveRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Verify session whenever accessing portal routes
  useEffect(() => {
    if (route === 'home') {
      setCheckingAuth(false);
      return;
    }

    let cancelled = false;
    setCheckingAuth(true);

    checkAuthSession()
      .then((activeSession) => {
        if (cancelled) return;
        setSession(activeSession);
        if (route === 'dashboard' && !activeSession) {
          navigate('/doctor-portal', true);
        } else if (route === 'login' && activeSession) {
          navigate('/doctor/dashboard', true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setSession(null);
        if (route === 'dashboard') {
          navigate('/doctor-portal', true);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingAuth(false);
      });

    return () => {
      cancelled = true;
    };
  }, [route, navigate]);

  const handleOpenDoctorPortal = useCallback(() => {
    navigate('/doctor-portal');
  }, [navigate]);

  const handleLoginSuccess = useCallback(
    (newSession: AuthSession) => {
      setSession(newSession);
      navigate('/doctor/dashboard', true);
    },
    [navigate]
  );

  const handleLoggedOut = useCallback(() => {
    setSession(null);
    navigate('/doctor-portal', true);
  }, [navigate]);

  const handleBackHome = useCallback(() => {
    navigate('/');
  }, [navigate]);

  if (route === 'login' || route === 'dashboard') {
    if (checkingAuth) {
      return (
        <MotionConfig reducedMotion="user">
          <div className="min-h-screen bg-ivory text-charcoal flex items-center justify-center">
            <div className="inline-flex items-center gap-2.5 text-sm font-sans text-forest-800">
              <Loader2 className="w-5 h-5 animate-spin text-forest-700" />
              <span>Verifying session…</span>
            </div>
          </div>
        </MotionConfig>
      );
    }

    if (route === 'dashboard' && session) {
      return (
        <MotionConfig reducedMotion="user">
          <DoctorDashboardPage
            session={session}
            onLoggedOut={handleLoggedOut}
            onBackHome={handleBackHome}
          />
        </MotionConfig>
      );
    }

    return (
      <MotionConfig reducedMotion="user">
        <DoctorLoginPage onSuccess={handleLoginSuccess} onBackHome={handleBackHome} />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-ivory text-charcoal flex flex-col selection:bg-forest-700 selection:text-ivory">
        {/* Sticky Navigation */}
        <Navbar onOpenDoctorPortal={handleOpenDoctorPortal} />

        <main className="flex-grow">
          {/* Editorial Hero */}
          <Hero />

          {/* About Section - Healthcare with a Human Touch */}
          <AboutSection />

          {/* 5 Departments - Expertise Across Specialities */}
          <DepartmentsSection />

          {/* 12 Facilities - Spaces Designed Around Care */}
          <FacilitiesSection />

          {/* Child-Friendly Care - A Little More Comfort for Little Ones */}
          <ChildFriendlySection />

          {/* Genuine Hospital Asymmetric Photo Gallery */}
          <GallerySection />

          {/* Contact, Emergency & Location Hub */}
          <ContactSection />
        </main>

        {/* Footer */}
        <Footer />
      </div>
    </MotionConfig>
  );
};

export default App;
