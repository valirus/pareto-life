import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import Nav from "./components/Nav";
import AuthScreen from "./screens/AuthScreen";
import ObjetivosScreen from "./screens/ObjetivosScreen";
import { AuthProvider, useAuth } from "./state/auth";

function Placeholder({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) {
  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <div className="page-head__eyebrow">{eyebrow}</div>
          <h1>{title}</h1>
          <p className="lede">{body}</p>
        </div>
      </div>
      <div className="empty">
        <h3>Próxima entrega</h3>
        <p className="muted">Esta pantalla se conecta al backend en la siguiente fase.</p>
      </div>
    </main>
  );
}

function AppRoutes() {
  const { status } = useAuth();

  if (status === "loading") {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 40, width: 220, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 160 }} />
        <p className="muted" style={{ marginTop: 16 }}>
          Verificando sesión…
        </p>
      </main>
    );
  }

  if (status === "anon") {
    return (
      <Routes>
        <Route path="/auth" element={<AuthScreen />} />
        <Route path="*" element={<Navigate to="/auth" replace />} />
      </Routes>
    );
  }

  return (
    <div className="app-shell">
      <Nav />
      <Routes>
        <Route path="/objetivos" element={<ObjetivosScreen />} />
        <Route
          path="/pareto"
          element={
            <Placeholder
              eyebrow="02 — Frontera de Pareto"
              title="Trade-offs entre pilares"
              body="Explora la frontera de 14 días, elige un punto y compara sacrificios Plan A vs Plan B."
            />
          }
        />
        <Route
          path="/sprint"
          element={
            <Placeholder
              eyebrow="03 — Sprint de 2 semanas"
              title="Calendario flexible y entregables"
              body="14 días agrupados en Semana 1 y Semana 2, checklist de entregables y exportación .ics / CSV."
            />
          }
        />
        <Route
          path="/asistente"
          element={
            <Placeholder
              eyebrow="04 — Asistente IA"
              title="Re-planificación conversacional"
              body="Propone cambios de restricciones como patch validado, simula el Plan B y espera tu confirmación."
            />
          }
        />
        <Route path="/auth" element={<Navigate to="/objetivos" replace />} />
        <Route path="*" element={<Navigate to="/objetivos" replace />} />
      </Routes>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
