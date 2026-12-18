import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { Modal } from '../components/Modal';
import type {
  EventAnalytics,
  EventRecord,
  OrganizerOverview,
  ReservationDetailsRecord,
  ReservationRecord,
  TicketStatus,
  VerificationLogEntry,
} from '../types';
import './AnalyticsView.css';

export function AnalyticsView() {
  const [overview, setOverview] = useState<OrganizerOverview | null>(null);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | ''>('');
  const [eventAnalytics, setEventAnalytics] = useState<EventAnalytics | null>(null);
  const [reservations, setReservations] = useState<ReservationRecord[]>([]);
  const [reservationStatusFilter, setReservationStatusFilter] = useState('');
  const [logs, setLogs] = useState<VerificationLogEntry[]>([]);
  const [resultFilter, setResultFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedReservation, setSelectedReservation] = useState<ReservationDetailsRecord | null>(null);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [invalidatingId, setInvalidatingId] = useState<number | null>(null);
  const [eventLoading, setEventLoading] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.getAnalyticsOverview(), api.listMyEvents()])
      .then(([ov, evList]) => {
        if (!active) return;
        setError(null);
        setOverview(ov);
        setEvents(evList);
        if (evList.length > 0) {
          setEventLoading(true);
          setLogsLoading(true);
          setSelectedEventId(evList[0].id);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load analytics');
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedEventId) return;
    let active = true;
    const id = Number(selectedEventId);
    Promise.all([
      api.getEventAnalytics(id),
      api.getEventReservations(id),
      api.getEventLogs(id, resultFilter || undefined),
    ])
      .then(([stats, eventReservations, logEntries]) => {
        if (!active) return;
        setError(null);
        setEventAnalytics(stats);
        setReservations(eventReservations);
        setLogs(logEntries);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load event stats');
          setEventAnalytics(null);
          setReservations([]);
          setLogs([]);
        }
      })
      .finally(() => {
        if (active) {
          setEventLoading(false);
          setLogsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedEventId, resultFilter]);

  const handleEventChange = (nextEventId: number) => {
    setSelectedEventId(nextEventId);
    setEventLoading(true);
    setLogsLoading(true);
    setError(null);
    setEventAnalytics(null);
    setReservations([]);
    setLogs([]);
    setSelectedReservation(null);
  };

  const handleResultFilterChange = (nextFilter: string) => {
    setResultFilter(nextFilter);
    setLogsLoading(true);
    setError(null);
    setLogs([]);
  };

  const refreshEventData = useCallback(async (eventId: number, filter: string) => {
    const [ov, stats, eventReservations, logEntries] = await Promise.all([
      api.getAnalyticsOverview(),
      api.getEventAnalytics(eventId),
      api.getEventReservations(eventId),
      api.getEventLogs(eventId, filter || undefined),
    ]);
    setOverview(ov);
    setEventAnalytics(stats);
    setReservations(eventReservations);
    setLogs(logEntries);
  }, []);

  const ticketBadgeClass = (status: TicketStatus) => {
    if (status === 'ACTIVE') return 'badge-valid';
    if (status === 'USED') return 'badge-neutral';
    return 'badge-danger';
  };

  const openReservationTickets = async (reservationId: number) => {
    setTicketsError(null);
    setTicketsLoading(true);
    try {
      const details = await api.getReservationDetails(reservationId);
      setSelectedReservation(details);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reservation tickets');
    } finally {
      setTicketsLoading(false);
    }
  };

  const handleInvalidateTicket = async (ticketId: number) => {
    if (!selectedReservation) return;
    if (!window.confirm(`Invalidate ticket #${ticketId}? This action cannot be undone.`)) return;

    setInvalidatingId(ticketId);
    setTicketsError(null);
    try {
      await api.invalidateTicket(ticketId);
      const updatedDetails = await api.getReservationDetails(selectedReservation.id);
      setSelectedReservation(updatedDetails);
      if (selectedEventId) {
        await refreshEventData(Number(selectedEventId), resultFilter);
      }
    } catch (err) {
      setTicketsError(err instanceof Error ? err.message : 'Failed to invalidate ticket');
    } finally {
      setInvalidatingId(null);
    }
  };

  const reservationBadgeClass = (status: ReservationRecord['status']) => {
    if (status === 'CONFIRMED') return 'badge-valid';
    if (status === 'PENDING') return 'badge-warn';
    if (status === 'CANCELLED') return 'badge-danger';
    return 'badge-neutral';
  };

  const logBadgeClass = (result: VerificationLogEntry['result']) => {
    if (result === 'VALID') return 'badge-valid';
    if (result === 'ALREADY_USED') return 'badge-warn';
    return 'badge-danger';
  };

  const filteredReservations = reservationStatusFilter
    ? reservations.filter((r) => r.status === reservationStatusFilter)
    : reservations;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Analytics</h1>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {overview && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Events</div>
            <div className="kpi-value">{overview.totalEvents}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Tickets Sold</div>
            <div className="kpi-value">{overview.confirmedTicketsSold}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Check-in Rate</div>
            <div className="kpi-value">{overview.checkInRate}%</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Total Revenue</div>
            <div className="kpi-value">{overview.simulatedRevenue.toFixed(2)} PLN</div>
          </div>
        </div>
      )}

      {events.length === 0 ? (
        <div className="empty-state">Create an event first to view analytics.</div>
      ) : (
        <>
          <div className="analytics-section">
            <div className="form-field">
              <label htmlFor="analytics-event-select">Event</label>
              <select
                id="analytics-event-select"
                className="input"
                value={selectedEventId}
                onChange={(e) => handleEventChange(Number(e.target.value))}
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>

            {eventLoading ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                Loading event stats...
              </p>
            ) : (
              eventAnalytics && (
                <>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.88rem',
                    }}
                  >
                    <span>
                      Occupancy: <strong>{eventAnalytics.currentOccupancy}</strong> /{' '}
                      {eventAnalytics.slots}
                    </span>
                    <span>
                      Revenue: <strong>{eventAnalytics.simulatedRevenue.toFixed(2)} PLN</strong>
                    </span>
                  </div>

                  <div className="analytics-bar-track">
                    <div
                      className="analytics-bar-fill"
                      style={{ width: `${Math.min(100, eventAnalytics.occupancyRate)}%` }}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <span className="badge badge-valid">
                      Active: {eventAnalytics.ticketsByStatus.ACTIVE ?? 0}
                    </span>
                    <span className="badge badge-neutral">
                      Used: {eventAnalytics.ticketsByStatus.USED ?? 0}
                    </span>
                    <span className="badge badge-danger">
                      Invalidated: {eventAnalytics.ticketsByStatus.INVALIDATED ?? 0}
                    </span>
                  </div>
                </>
              )
            )}
          </div>

          <div className="analytics-section">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                flexWrap: 'wrap',
                marginBottom: '0.9rem',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Reservations</h2>

              <select
                className="input"
                style={{ maxWidth: '210px' }}
                value={reservationStatusFilter}
                onChange={(e) => setReservationStatusFilter(e.target.value)}
                aria-label="Filter event reservations"
              >
                <option value="">All Statuses</option>
                <option value="CONFIRMED">CONFIRMED</option>
                <option value="PENDING">PENDING</option>
                <option value="CANCELLED">CANCELLED</option>
                <option value="EXPIRED">EXPIRED</option>
              </select>
            </div>

            {eventLoading ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                Loading reservations...
              </p>
            ) : filteredReservations.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                No reservations found.
              </p>
            ) : (
              <div className="logs-table-wrap">
                <table className="logs-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Participant</th>
                      <th>Quantity</th>
                      <th>Status</th>
                      <th>Created</th>
                      <th>Expires</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReservations.map((res) => (
                      <tr key={res.id}>
                        <td>#{res.id}</td>
                        <td>{res.user_name ?? `User #${res.user_id}`}</td>
                        <td>{res.quantity}</td>
                        <td>
                          <span className={`badge ${reservationBadgeClass(res.status)}`}>
                            {res.status}
                          </span>
                        </td>
                        <td>{new Date(res.created_at).toLocaleString()}</td>
                        <td>
                          {res.status === 'PENDING'
                            ? new Date(res.expires_at).toLocaleString()
                            : '—'}
                        </td>
                        <td>
                          {res.status === 'CONFIRMED' || res.status === 'CANCELLED' ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={ticketsLoading}
                              onClick={() => void openReservationTickets(res.id)}
                            >
                              Tickets
                            </button>
                          ) : (
                            '-'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="analytics-section">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                flexWrap: 'wrap',
                marginBottom: '0.9rem',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Scan Log</h2>

              <select
                className="input"
                style={{ maxWidth: '210px' }}
                value={resultFilter}
                onChange={(e) => handleResultFilterChange(e.target.value)}
                aria-label="Filter scan logs"
              >
                <option value="">All Results</option>
                <option value="VALID">VALID</option>
                <option value="ALREADY_USED">ALREADY_USED</option>
                <option value="INVALID">INVALID</option>
                <option value="WRONG_EVENT">WRONG_EVENT</option>
                <option value="UNAUTHORIZED">UNAUTHORIZED</option>
              </select>
            </div>

            {eventLoading || logsLoading ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                Loading scan logs...
              </p>
            ) : logs.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                No scans recorded.
              </p>
            ) : (
              <div className="logs-table-wrap">
                <table className="logs-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Ticket</th>
                      <th>Result</th>
                      <th>Scanned By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td>{new Date(log.scannedAt).toLocaleString()}</td>
                        <td>#{log.ticketId}</td>
                        <td>
                          <span className={`badge ${logBadgeClass(log.result)}`}>{log.result}</span>
                        </td>
                        <td>
                          {log.scannerName} ({log.scannerMaskedLogin})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <Modal
        open={Boolean(selectedReservation)}
        title={
          selectedReservation ? `Tickets for Reservation #${selectedReservation.id}` : 'Tickets'
        }
        onClose={() => setSelectedReservation(null)}
        wide
      >
        {selectedReservation && (
          <>
            {ticketsError && <div className="alert-error">{ticketsError}</div>}

            {selectedReservation.tickets.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                No tickets issued for this reservation.
              </p>
            ) : (
              <div className="logs-table-wrap">
                <table className="logs-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Owner</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedReservation.tickets.map((t) => (
                      <tr key={t.id}>
                        <td>#{t.id}</td>
                        <td>{t.owner_name}</td>
                        <td>
                          <span className={`badge ${ticketBadgeClass(t.status)}`}>{t.status}</span>
                        </td>
                        <td>
                          {t.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={invalidatingId === t.id}
                              onClick={() => void handleInvalidateTicket(t.id)}
                            >
                              {invalidatingId === t.id ? 'Invalidating...' : 'Invalidate'}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}