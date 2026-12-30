import { useState, type FormEvent } from "react";

import { errorMessage } from "../api/client";
import { useAuth } from "../state/auth";

type Mode = "login" | "register";

export default function AuthScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !email.includes("@")) {
      setError("Ingresa un correo válido.");
      return;
    }
    if (mode === "register" && password.length < 8) {
      setError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (mode === "register" && password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    if (mode === "login" && password.length < 1) {
      setError("Ingresa tu contraseña.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        await login(email.trim(), password);
      } else {
        await register(email.trim(), password);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <div>
          <div className="wordmark">
            pareto<span>·</span>life
          </div>
          <h1 style={{ marginTop: "var(--space-10)" }}>
            Tu semana no se llena sola. <em>La diseñas tú.</em>
          </h1>
          <p className="muted" style={{ marginTop: "var(--space-4)", maxWidth: "42ch" }}>
            Organiza tus metas, descanso y tiempo personal en un horario realista de dos semanas
            sin sobrecargarte.
          </p>
        </div>

        <ol className="auth-highlights">
          <li>
            <span className="auth-highlights__num">1</span>
            <span>Define tus actividades y cuántas horas quieres dedicarles cada semana.</span>
          </li>
          <li>
            <span className="auth-highlights__num">2</span>
            <span>Compara 3 planes equilibrados listos para elegir según tu momento.</span>
          </li>
          <li>
            <span className="auth-highlights__num">3</span>
            <span>Recibe tu horario de 14 días, expórtalo a tu calendario y ajústalo si surge un imprevisto.</span>
          </li>
        </ol>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <div className="auth-switch" role="tablist" aria-label="Acceso">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={`auth-tab${mode === "login" ? " active" : ""}`}
              onClick={() => switchMode("login")}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={`auth-tab${mode === "register" ? " active" : ""}`}
              onClick={() => switchMode("register")}
            >
              Crear cuenta
            </button>
          </div>

          <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
            {mode === "login"
              ? "Entra con tu correo y contraseña para ver tu plan."
              : "Crea una cuenta personal para guardar tus actividades y horarios."}
          </p>

          <form onSubmit={onSubmit} noValidate style={{ display: "grid", gap: "var(--space-4)" }}>
            <div className="field">
              <label htmlFor="auth-email">Correo electrónico</label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="tu@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={error ? "true" : undefined}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="auth-password">Contraseña</label>
              <input
                id="auth-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={error ? "true" : undefined}
                required
              />
              <button type="button" className="link-button" onClick={() => setShowPassword((v) => !v)}>
                {showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
              </button>
              {mode === "register" && <span className="hint">Mínimo 8 caracteres.</span>}
            </div>
            {mode === "register" && (
              <div className="field">
                <label htmlFor="auth-confirm">Repetir contraseña</label>
                <input
                  id="auth-confirm"
                  name="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  aria-invalid={error ? "true" : undefined}
                  required
                />
              </div>
            )}

            {error && (
              <div className="notice notice--error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="btn btn--primary btn--lg btn--full" disabled={busy}>
              {busy
                ? mode === "login"
                  ? "Entrando…"
                  : "Creando cuenta…"
                : mode === "login"
                  ? "Entrar"
                  : "Crear cuenta y empezar"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
