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
          <div className="wordmark" style={{ fontSize: "var(--text-xl)" }}>
            pareto<span>·</span>life
          </div>
          <h1 style={{ marginTop: "var(--space-12)" }}>
            Tu tiempo no se reparte solo. <em>Se decide.</em>
          </h1>
        </div>
        <div className="auth-aside__foot">
          <p>14 días = 20,160 minutos. Frontera de Pareto, sprint de 2 semanas y re-planificación ante imprevistos.</p>
          <p style={{ marginTop: "var(--space-3)" }}>
            Cada cuenta guarda sus propios pilares, actividades y planes. El optimizador calcula; tú confirmas.
          </p>
        </div>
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
              ? "Entra con tu correo y contraseña."
              : "Regístrate con un correo y una contraseña de al menos 8 caracteres."}
          </p>

          <form onSubmit={onSubmit} noValidate style={{ display: "grid", gap: "var(--space-4)" }}>
            <div className="field">
              <label htmlFor="auth-email">Correo</label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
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
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={error ? "true" : undefined}
                required
              />
              {mode === "register" && (
                <span className="hint">Mínimo 8 caracteres.</span>
              )}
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

            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy
                ? mode === "login"
                  ? "Entrando…"
                  : "Creando cuenta…"
                : mode === "login"
                  ? "Entrar"
                  : "Crear cuenta y entrar"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
