import { useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { isMobileDevice } from '../utils/deviceDetection';
import { ProfileModal } from './ProfileModal';
import './Layout.css';

interface NavItem {
  to: string;
  label: string;
  icon: string;
}

export function Layout() {
  const { user, loading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const mobileDevice = useMemo(() => isMobileDevice(), []);

  if (loading) {
    return <div style={{ padding: '2rem' }}>Loading...</div>;
  }

  const navItems: NavItem[] = !user
    ? [{ to: '/events', label: 'Events', icon: '📅' }]
    : user.role === 'ORGANIZER'
    ? [
        { to: '/events', label: 'Events', icon: '📅' },
        { to: '/analytics', label: 'Analytics', icon: '📊' },
        ...(mobileDevice ? [{ to: '/scanner', label: 'Scanner', icon: '📷' }] : []),
      ]
    : [
        { to: '/events', label: 'Events', icon: '📅' },
        { to: '/tickets', label: 'Tickets', icon: '🎟️' },
        { to: '/orders', label: 'Orders', icon: '🧾' },
        ...(mobileDevice ? [{ to: '/scanner', label: 'Scanner', icon: '📷' }] : []),
      ];

  const initials = user
    ? user.name
        .split(' ')
        .map((part) => part[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : '';

  return (
    <div className="app-shell">
      <header className="topbar">
        <NavLink to="/events" className="brand-mark">
          <span className="brand-stamp">EP</span>
          <span>EventPass</span>
        </NavLink>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={toggleTheme}
            aria-label="Toggle theme"
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>

          {user ? (
            <button
              type="button"
              className="profile-trigger"
              onClick={() => setProfileOpen(true)}
              aria-label="Open profile settings"
            >
              <span className="profile-avatar">{initials || 'U'}</span>
              <span>{user.name}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => navigate('/login')}
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      <div className="shell-body">
        <nav className="desktop-rail" aria-label="Primary navigation">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `rail-link ${isActive ? 'active' : ''}`}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <main className="main-content">
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `mobile-nav-link ${isActive ? 'active' : ''}`}
          >
            <span style={{ fontSize: '1.1rem' }}>{item.icon}</span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {user && <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />}
    </div>
  );
}