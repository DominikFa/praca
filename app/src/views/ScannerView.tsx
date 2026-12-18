import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import { api, ApiError } from '../api/client';
import { Modal } from '../components/Modal';
import type { EventRecord, VerifyTicketResponse } from '../types';
import { isMobileDevice } from '../utils/deviceDetection';
import './ScannerView.css';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}

interface ScanErrorState {
  kind: 'offline' | 'server' | 'client';
  message: string;
  token: string;
}

export function ScannerView() {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyScanRef = useRef(false);

  const [events, setEvents] = useState<EventRecord[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | ''>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [scanResult, setScanResult] = useState<VerifyTicketResponse | null>(null);
  const [scanError, setScanError] = useState<ScanErrorState | null>(null);

  useEffect(() => {
    if (!isMobileDevice()) {
      navigate('/events', { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    if (!isMobileDevice()) return;
    api
      .getScannerEvents()
      .then((list) => {
        setEvents(list);
        if (list.length > 0) setSelectedEventId(list[0].id);
      })
      .catch((err) => {
        setCameraError(err instanceof Error ? err.message : 'Failed to load events');
      });
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const submitTokenForVerification = useCallback(
    async (token: string): Promise<boolean> => {
      const trimmed = token.trim();
      if (!selectedEventId || !trimmed || busyScanRef.current) return false;
      busyScanRef.current = true;
      setVerifying(true);
      setScanError(null);
      setScanResult(null);

      try {
        const result = await api.verifyTicket({
          qrToken: trimmed,
          eventId: Number(selectedEventId),
        });
        setScanResult(result);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.isOffline) {
          setScanError({
            kind: 'offline',
            message: err.isTimeout
              ? 'Request timed out. Do not reject this ticket yet — retry once the connection stabilizes.'
              : 'Network connection lost. Ticket status could not be confirmed — retry once online.',
            token: trimmed,
          });
        } else if (err instanceof ApiError && err.status >= 500) {
          setScanError({
            kind: 'server',
            message:
              'Verification service encountered a temporary server error. The ticket was not modified — please retry.',
            token: trimmed,
          });
        } else {
          setScanError({
            kind: 'client',
            message: err instanceof Error ? err.message : 'Verification request failed.',
            token: trimmed,
          });
        }
        return false;
      } finally {
        setVerifying(false);
      }
    },
    [selectedEventId]
  );

  const handleRetryVerification = async () => {
    if (!scanError || verifying) return;
    const tokenToRetry = scanError.token;
    setScanError(null);
    busyScanRef.current = false;
    const ok = await submitTokenForVerification(tokenToRetry);
    if (ok) {
      setManualToken((prev) => (prev.trim() === tokenToRetry ? '' : prev));
    }
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!window.isSecureContext) {
      setCameraError('Camera access requires a secure HTTPS connection.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera is not available in this browser. Use manual token input below.');
      return;
    }

    stopCamera();

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;

      const video = videoRef.current;
      if (video) {
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
        video.muted = true;
        video.autoplay = true;
        video.srcObject = stream;

        await new Promise<void>((resolve) => {
          if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
            resolve();
            return;
          }
          video.onloadedmetadata = () => resolve();
        });

        await video.play();
      }

      setCameraActive(true);
    } catch (err) {
      stopCamera();
      const errName = (err as { name?: string })?.name;
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError('Camera access denied. Check browser permissions or enter token manually.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraError('No camera found on this device. Enter the token manually below.');
      } else {
        setCameraError('Unable to start camera preview. Enter the token manually below.');
      }
    }
  };

  useEffect(() => {
    if (!cameraActive || !selectedEventId) return;

    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;

    let nativeDetector: BarcodeDetectorLike | null = null;
    if (DetectorCtor) {
      try {
        nativeDetector = new DetectorCtor({ formats: ['qr_code'] });
      } catch {
        nativeDetector = null;
      }
    }

    const decodeWithCanvasFallback = (video: HTMLVideoElement): string | null => {
      const canvas = canvasRef.current;
      if (!canvas || video.videoWidth === 0 || video.videoHeight === 0) return null;

      const targetWidth = Math.min(video.videoWidth, 640);
      const scale = targetWidth / video.videoWidth;
      const targetHeight = Math.round(video.videoHeight * scale);

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      const code = jsQR(imageData.data, targetWidth, targetHeight, {
        inversionAttempts: 'dontInvert',
      });
      return code?.data ?? null;
    };

    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      if (!video || busyScanRef.current || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }

      try {
        if (nativeDetector) {
          const codes = await nativeDetector.detect(video);
          if (codes.length > 0 && codes[0].rawValue) {
            await submitTokenForVerification(codes[0].rawValue);
          }
        } else {
          const decodedValue = decodeWithCanvasFallback(video);
          if (decodedValue) {
            await submitTokenForVerification(decodedValue);
          }
        }
      } catch {
        // Ignore transient frame decoding errors and continue scanning
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [cameraActive, selectedEventId, submitTokenForVerification]);

  const handleManualVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualToken.trim()) return;
    const ok = await submitTokenForVerification(manualToken);
    if (ok) {
      setManualToken('');
    }
  };

  const handleCloseResultModal = () => {
    setScanResult(null);
    setScanError(null);
    busyScanRef.current = false;
  };

  return (
    <div className="scanner-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Scanner</h1>
        </div>
      </div>

      {events.length === 0 ? (
        <div className="empty-state">No events available to scan right now.</div>
      ) : (
        <div className="scanner-card">
          <div className="form-field">
            <label htmlFor="scanner-event-select">Event</label>
            <select
              id="scanner-event-select"
              className="input"
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(Number(e.target.value))}
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>

          {cameraError && <div className="alert-error">{cameraError}</div>}

          <div className="camera-viewport">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              style={{ display: cameraActive ? 'block' : 'none' }}
            />
            <canvas ref={canvasRef} className="camera-hidden-canvas" aria-hidden="true" />
            {cameraActive && <div className="camera-reticle" />}
            {!cameraActive && <span className="camera-off-label">Camera off</span>}
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.1rem' }}>
            {!cameraActive ? (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => void startCamera()}
              >
                Start Camera
              </button>
            ) : (
              <button type="button" className="btn btn-danger btn-block" onClick={stopCamera}>
                Stop Camera
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleManualVerify(e)}>
            <div className="form-field">
              <label htmlFor="manual-qr-token">Manual Token Input</label>
              <input
                id="manual-qr-token"
                className="input"
                placeholder="Paste QR token..."
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn btn-secondary btn-block"
              disabled={verifying || !manualToken.trim()}
            >
              {verifying ? 'Checking...' : 'Verify Ticket'}
            </button>
          </form>
        </div>
      )}

      <Modal
        open={Boolean(scanResult || scanError)}
        title={scanError ? 'Verification Interrupted' : 'Scan Result'}
        onClose={handleCloseResultModal}
      >
        {scanResult && (
          <>
            <div
              className={`scan-outcome-banner ${
                scanResult.valid
                  ? 'scan-outcome-banner--valid'
                  : 'scan-outcome-banner--invalid'
              }`}
            >
              <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>{scanResult.result}</div>
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.92rem' }}>{scanResult.message}</p>
            </div>

            {scanResult.result === 'ALREADY_USED' && scanResult.firstScannedAt && (
              <div style={{ fontSize: '0.88rem', marginBottom: '0.75rem' }}>
                <strong>First verified at:</strong>{' '}
                {new Date(scanResult.firstScannedAt).toLocaleString()}
              </div>
            )}

            {scanResult.ticket && (
              <div style={{ fontSize: '0.88rem', marginBottom: '1rem' }}>
                <div>
                  <strong>Ticket:</strong> #{scanResult.ticket.id}
                </div>
                <div>
                  <strong>Holder:</strong> {scanResult.ticket.ownerName}
                </div>
                <div>
                  <strong>Event:</strong> {scanResult.ticket.eventName}
                </div>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleCloseResultModal}
            >
              Scan Next
            </button>
          </>
        )}

        {scanError && (
          <>
            <div className="scan-outcome-banner scan-outcome-banner--warn">
              <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                {scanError.kind === 'offline'
                  ? 'Connection Error'
                  : scanError.kind === 'server'
                  ? 'Server Error'
                  : 'Request Error'}
              </div>
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.92rem' }}>{scanError.message}</p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {(scanError.kind === 'offline' || scanError.kind === 'server') && (
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  disabled={verifying}
                  onClick={() => void handleRetryVerification()}
                >
                  {verifying ? 'Retrying...' : 'Retry Verification'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-block"
                onClick={handleCloseResultModal}
              >
                Dismiss
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}