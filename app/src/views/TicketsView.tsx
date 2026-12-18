import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import { Modal } from '../components/Modal';
import { UserSearchDrawer } from '../components/UserSearchDrawer';
import { useAuth } from '../context/AuthContext';
import type { TicketRecord } from '../types';
import { downloadTicketPdf, generateQrDataUrl } from '../utils/ticketGenerator';
import './TicketsView.css';

interface CachedTicketsEntry {
  tickets: TicketRecord[];
  cachedAt: string;
}

function getTicketCacheKey(userId: number): string {
  return `eventpass_tickets_cache_${userId}`;
}

function readCachedTickets(userId: number): CachedTicketsEntry | null {
  try {
    const raw = localStorage.getItem(getTicketCacheKey(userId));
    return raw ? (JSON.parse(raw) as CachedTicketsEntry) : null;
  } catch {
    return null;
  }
}

function writeCachedTickets(userId: number, tickets: TicketRecord[]): string {
  const cachedAt = new Date().toISOString();
  localStorage.setItem(getTicketCacheKey(userId), JSON.stringify({ tickets, cachedAt }));
  return cachedAt;
}

export function TicketsView() {
  const { user, logout } = useAuth();
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOfflineData, setIsOfflineData] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [activeTicket, setActiveTicket] = useState<TicketRecord | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const [transferTicket, setTransferTicket] = useState<TicketRecord | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const fetchTicketsForUser = useCallback(async (userId: number) => {
    try {
      const data = await api.getMyTickets();
      setTickets(data);
      const syncedAt = writeCachedTickets(userId, data);
      setLastSyncedAt(syncedAt);
      setIsOfflineData(false);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setTickets([]);
        setError(err.message);
        await logout();
        return;
      }
      const cached = readCachedTickets(userId);
      if (cached) {
        setTickets(cached.tickets);
        setLastSyncedAt(cached.cachedAt);
        setIsOfflineData(true);
      } else {
        setError(
          err instanceof ApiError && err.isOffline
            ? 'You are offline and no locally saved tickets were found. Connect to the internet to sync your wallet.'
            : err instanceof Error
            ? err.message
            : 'Failed to load tickets'
        );
      }
    }
  }, [logout]);

  const loadTickets = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      await fetchTicketsForUser(user.id);
    } finally {
      setLoading(false);
    }
  }, [user, fetchTicketsForUser]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    fetchTicketsForUser(user.id).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user, fetchTicketsForUser]);

  const openQrModal = async (ticket: TicketRecord) => {
    setActiveTicket(ticket);
    setQrDataUrl(null);
    const dataUrl = await generateQrDataUrl(ticket.qrToken);
    setQrDataUrl(dataUrl);
  };

  const statusBadgeClass = (status: TicketRecord['status']) => {
    if (status === 'ACTIVE') return 'badge-valid';
    if (status === 'USED') return 'badge-neutral';
    return 'badge-danger';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Tickets</h1>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={loading || !isOnline}
          onClick={() => void loadTickets()}
        >
          Refresh
        </button>
      </div>

      {(!isOnline || isOfflineData) && (
        <div className="alert-info">
          <strong>Offline mode:</strong> Showing locally cached tickets
          {lastSyncedAt ? ` (last synced ${new Date(lastSyncedAt).toLocaleString()})` : ''}.
          QR code display and PDF export remain available without an internet connection.
        </div>
      )}

      {error && <div className="alert-error">{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-secondary)' }}>Loading tickets...</p>
      ) : tickets.length === 0 ? (
        <div className="empty-state">You don't have any tickets yet.</div>
      ) : (
        <div className="tickets-grid">
          {tickets.map((ticket) => {
            const isActive = ticket.status === 'ACTIVE';
            return (
              <article
                key={ticket.id}
                className={`ticket-stub ${!isActive ? 'ticket-stub--inactive' : ''}`}
              >
                <div>
                  <div className="ticket-stub-header">
                    <div>
                      <div className="ticket-id-tag">
                        TICKET #{ticket.id} · ORDER #{ticket.reservation_id}
                      </div>
                      <h2 className="event-title" style={{ marginTop: '0.2rem' }}>
                        {ticket.event_name}
                      </h2>
                    </div>
                    <span className={`badge ${statusBadgeClass(ticket.status)}`}>
                      {ticket.status}
                    </span>
                  </div>

                  <div
                    style={{
                      marginTop: '0.75rem',
                      fontSize: '0.85rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div>
                      <strong>Holder:</strong> {ticket.owner_name}
                    </div>
                    <div>
                      <strong>Starts:</strong> {new Date(ticket.event_start).toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="ticket-stub-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!isActive}
                    onClick={() => void openQrModal(ticket)}
                  >
                    Show QR
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void downloadTicketPdf(ticket)}
                  >
                    PDF
                  </button>
                  {isActive && (
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={!isOnline}
                      title={
                        !isOnline
                          ? 'Transferring tickets requires an active internet connection'
                          : undefined
                      }
                      onClick={() => setTransferTicket(ticket)}
                    >
                      Transfer
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(activeTicket)}
        title={activeTicket ? activeTicket.event_name : 'Ticket'}
        onClose={() => setActiveTicket(null)}
      >
        {activeTicket && (
          <>
            <div className="qr-optical-box">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt={`QR code for ticket #${activeTicket.id}`} />
              ) : (
                <p>Generating QR code...</p>
              )}
              <div className="qr-caption">
                TICKET #{activeTicket.id} · {activeTicket.owner_name}
              </div>
            </div>

            <div
              style={{
                fontSize: '0.86rem',
                color: 'var(--text-secondary)',
                marginBottom: '1rem',
              }}
            >
              <div>
                <strong>Starts:</strong> {new Date(activeTicket.event_start).toLocaleString()}
              </div>
              <div>
                <strong>Ends:</strong> {new Date(activeTicket.event_end).toLocaleString()}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={() => void downloadTicketPdf(activeTicket)}
            >
              Download PDF
            </button>
          </>
        )}
      </Modal>

      <UserSearchDrawer
        open={Boolean(transferTicket)}
        title={transferTicket ? `Transfer Ticket #${transferTicket.id}` : 'Transfer Ticket'}
        actionLabel="Transfer Ticket"
        onClose={() => setTransferTicket(null)}
        extraFields={
          <div className="alert-info">
            Your current ticket (#{transferTicket?.id}) will be canceled and a new active ticket
            will be sent to the selected user.
          </div>
        }
        onConfirm={async (recipient) => {
          if (!transferTicket) return;
          await api.transferTicket(transferTicket.id, recipient.id);
          await loadTickets();
        }}
      />
    </div>
  );
}