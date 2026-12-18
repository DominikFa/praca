import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { UserSearchResult } from '../types';
import { Drawer } from './Drawer';
import './UserSearchDrawer.css';

interface UserSearchDrawerProps {
  open: boolean;
  title: string;
  actionLabel: string;
  onClose: () => void;
  onConfirm: (selectedUser: UserSearchResult) => Promise<void>;
  extraFields?: ReactNode;
}

function UserSearchDrawerContent({
  actionLabel,
  onClose,
  onConfirm,
  extraFields,
}: Omit<UserSearchDrawerProps, 'open' | 'title'>) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [selected, setSelected] = useState<UserSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const users = await api.searchUsers(trimmed);
        if (active) setResults(users);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        if (active) setSearching(false);
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  const handleConfirm = async () => {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(selected);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {error && <div className="alert-error">{error}</div>}

      <div className="form-field">
        <label htmlFor="user-search-input">Search by Name or Nickname</label>
        <input
          id="user-search-input"
          className="input"
          placeholder="Type at least 2 characters..."
          value={query}
          onChange={(e) => {
            const nextQuery = e.target.value;
            setQuery(nextQuery);
            setSelected(null);
            if (nextQuery.trim().length < 2) {
              setResults([]);
            }
          }}
        />
      </div>

      {searching && (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Searching...</p>
      )}

      {!searching && query.trim().length >= 2 && results.length === 0 && (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          No matching users found.
        </p>
      )}

      <div className="user-search-list">
        {results.map((u) => {
          const isSelected = selected?.id === u.id;
          return (
            <button
              key={u.id}
              type="button"
              className={`user-search-item ${isSelected ? 'user-search-item--selected' : ''}`}
              onClick={() => setSelected(u)}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{u.name}</div>
                <div className="user-search-mask">Email: {u.maskedLogin}</div>
              </div>
              <span className={`badge ${isSelected ? 'badge-valid' : 'badge-neutral'}`}>
                {isSelected ? 'Selected' : `#${u.id}`}
              </span>
            </button>
          );
        })}
      </div>

      {selected && (
        <div style={{ marginTop: '1.25rem' }}>
          {extraFields}
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? 'Processing...' : `${actionLabel} (${selected.name})`}
          </button>
        </div>
      )}
    </>
  );
}

export function UserSearchDrawer({
  open,
  title,
  actionLabel,
  onClose,
  onConfirm,
  extraFields,
}: UserSearchDrawerProps) {
  return (
    <Drawer open={open} title={title} onClose={onClose}>
      {open && (
        <UserSearchDrawerContent
          actionLabel={actionLabel}
          onClose={onClose}
          onConfirm={onConfirm}
          extraFields={extraFields}
        />
      )}
    </Drawer>
  );
}