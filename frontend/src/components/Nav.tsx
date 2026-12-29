import { NavLink } from "react-router-dom";

import { useAuth } from "../state/auth";

const STEPS = [
  { to: "/objetivos", step: "1", label: "Actividades" },
  { to: "/pareto", step: "2", label: "Opciones de plan" },
  { to: "/sprint", step: "3", label: "Mi horario" },
];

export default function Nav() {
  const { user, logout } = useAuth();

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <div className="site-header__bar">
          <NavLink to="/objetivos" className="wordmark" aria-label="pareto-life inicio">
            pareto<span>·</span>life
          </NavLink>

          <nav className="steps-nav" aria-label="Pasos de planificación">
            {STEPS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `step-link${isActive ? " active" : ""}`}
              >
                <span className="step-link__num" aria-hidden="true">
                  {item.step}
                </span>
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="site-header__right">
            <NavLink
              to="/asistente"
              className={({ isActive }) => `assistant-nav-link${isActive ? " active" : ""}`}
            >
              Asistente
            </NavLink>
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
