import { NavLink } from "react-router-dom";

import { useAuth } from "../state/auth";

const TABS = [
  { to: "/objetivos", label: "Objetivos" },
  { to: "/pareto", label: "Frontera" },
  { to: "/sprint", label: "Sprint" },
  { to: "/asistente", label: "Asistente" },
];

export default function Nav() {
  const { user, logout } = useAuth();

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <div className="site-header__top">
          <NavLink to="/objetivos" className="wordmark" aria-label="pareto-life inicio">
            pareto<span>·</span>life
          </NavLink>
          <div className="session">
            {user && (
              <span className="session__email" title={user.email}>
                {user.email}
              </span>
            )}
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void logout()}>
              Salir
            </button>
          </div>
        </div>
        <nav className="tabs" aria-label="Secciones principales">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) => `tab${isActive ? " active" : ""}`}
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </header>
  );
}
