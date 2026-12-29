import { NavLink } from "react-router-dom";

import { useAuth } from "../state/auth";

const STEPS = [
  { to: "/objetivos", num: "1", label: "Actividades" },
  { to: "/pareto", num: "2", label: "Elegir plan" },
  { to: "/sprint", num: "3", label: "Calendario" },
];

export default function Nav() {
  const { user, logout } = useAuth();

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <div className="site-header__bar">
          <NavLink to="/sprint" className="wordmark" aria-label="pareto-life inicio">
            pareto<span>·</span>life
          </NavLink>

          <nav className="steps-nav" aria-label="Secciones principales">
            {STEPS.map((step) => (
              <NavLink
                key={step.to}
                to={step.to}
                className={({ isActive }) => `step-link${isActive ? " active" : ""}`}
              >
                <span className="step-link__num">{step.num}</span>
                {step.label}
              </NavLink>
            ))}
          </nav>

          <div className="site-header__right">
            <NavLink
              to="/asistente"
              className={({ isActive }) =>
                `assistant-nav-link${isActive ? " active" : ""}`
              }
            >
              Asistente IA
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
