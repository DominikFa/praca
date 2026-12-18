import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { isIosSafari, isMobileDevice } from './utils/deviceDetection';
import './PWABadge.css';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function PWABadge() {

  const SW_UPDATE_INTERVAL_MS = Number(import.meta.env.VITE_SW_UPDATE_INTERVAL_MS);
  if (!Number.isInteger(SW_UPDATE_INTERVAL_MS) || SW_UPDATE_INTERVAL_MS < 0) {
    throw new Error('VITE_SW_UPDATE_INTERVAL_MS must be a non-negative integer');
  }

  const period = SW_UPDATE_INTERVAL_MS;
  const mobile = isMobileDevice();
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(() => {
    if (typeof window === 'undefined' || !isMobileDevice()) return false;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    return !isStandalone && isIosSafari();
  });

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(swUrl, r) {
      if (period <= 0) return;
      if (r?.active?.state === 'activated') {
        registerPeriodicSync(period, swUrl, r);
      } else if (r?.installing) {
        r.installing.addEventListener('statechange', (e) => {
          const sw = e.target as ServiceWorker;
          if (sw.state === 'activated') registerPeriodicSync(period, swUrl, r);
        });
      }
    },
  });

  useEffect(() => {
    if (!mobile) return;

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

    if (isStandalone) return;

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setInstallPrompt(null);
      setShowIosHint(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    if (isIosSafari()) {
      setShowIosHint(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [mobile]);


  if (!mobile) return null;

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  if (!needRefresh && !installPrompt && !showIosHint) {
    return null;
  }

  return (
    <div className="PWABadge" role="region" aria-live="polite">
      {needRefresh && (
        <div className="PWABadge-toast">
          <div className="PWABadge-content">
            <div className="PWABadge-title">Update Available</div>
            <p className="PWABadge-message">
              A new version of EventPass is ready. Reload to apply updates.
            </p>
          </div>
          <div className="PWABadge-buttons">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => updateServiceWorker(true)}
            >
              Reload
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setNeedRefresh(false)}
            >
              Later
            </button>
          </div>
        </div>
      )}

      {!needRefresh && installPrompt && (
        <div className="PWABadge-toast">
          <div className="PWABadge-content">
            <div className="PWABadge-title">Install EventPass</div>
            <p className="PWABadge-message">
              Add to your home screen for quick gate scanning and offline ticket access.
            </p>
          </div>
          <div className="PWABadge-buttons">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleInstallClick()}
            >
              Install
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setInstallPrompt(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {!needRefresh && !installPrompt && showIosHint && (
        <div className="PWABadge-toast">
          <div className="PWABadge-content">
            <div className="PWABadge-title">Install on iOS</div>
            <p className="PWABadge-message">
              Tap <strong>Share</strong> in Safari and choose <strong>Add to Home Screen</strong>.
            </p>
          </div>
          <div className="PWABadge-buttons">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowIosHint(false)}
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default PWABadge;

function registerPeriodicSync(period: number, swUrl: string, r: ServiceWorkerRegistration) {
  if (period <= 0) return;

  setInterval(async () => {
    if ('onLine' in navigator && !navigator.onLine) return;

    const resp = await fetch(swUrl, {
      cache: 'no-store',
      headers: {
        cache: 'no-store',
        'cache-control': 'no-cache',
      },
    });

    if (resp?.status === 200) await r.update();
  }, period);
}