import { NavLink, useLocation } from "react-router-dom";

import { useAuth } from "../state/auth";

const LINKS = [
  { to: "/", label: "Inicio" },
  { to: "/actividades", label: "Actividades" },
  { to: "/pareto", label: "Planificar" },
  { to: "/sprint", label: "Calendario" },
  { to: "/asistente", label: "Asistente IA" },
];

export default function Nav() {
  const { user, logout } = useAuth();
  const location = useLocation();

  return (
    <header className="site-header" aria-label="Encabezado principal">
      <div className="site-header__inner">
        <div className="site-header__bar">
          <NavLink to="/" className="wordmark" aria-label="pareto-life inicio">
            pareto<span>·</span>life
          </NavLink>

          <nav className="main-nav" aria-label="Navegación principal">
            {LINKS.map((link) => {
              const active =
                link.to === "/"
                  ? location.pathname === "/"
                  : location.pathname.startsWith(link.to);
              return (
                <NavLink
                  key={link.to}
                  to={link.to}
                  className={`nav-link${active ? " nav-link--active" : ""}`}
                >
                  {link.label}
                </NavLink>
              );
            })}
          </nav>

          <div className="site-header__right">
            <div className="session">
              {user && (
                <span className="session__email" title={user.email}>
                  {user.email}
                </span>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void logout()}
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
