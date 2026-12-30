import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import Nav from "./components/Nav";
import AsistenteScreen from "./screens/AsistenteScreen";
import AuthScreen from "./screens/AuthScreen";
import DashboardScreen from "./screens/DashboardScreen";
import ObjetivosScreen from "./screens/ObjetivosScreen";
import ParetoScreen from "./screens/ParetoScreen";
import SprintScreen from "./screens/SprintScreen";
import { AuthProvider, useAuth } from "./state/auth";

function AppRoutes() {
  const { status } = useAuth();

  if (status === "loading") {
    return (
      <main className="page-shell" aria-busy="true">
        <div className="skeleton" style={{ height: 40, width: 220, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 160 }} />
        <p className="muted" style={{ marginTop: 16 }}>
          Despertando la app. La primera vez puede tardar un minuto.
        </p>
      </main>
    );
  }

  if (status === "offline") {
    return (
      <main className="page-shell">
        <div className="notice notice--error" role="alert">
          No pudimos conectar con el servidor. Tu sesión sigue guardada.
        </div>
        <button type="button" className="btn" onClick={() => window.location.reload()}>
          Reintentar
        </button>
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
        <Route path="/auth" element={<Navigate to="/" replace />} />
        <Route path="/" element={<DashboardScreen />} />
        <Route path="/objetivos" element={<Navigate to="/actividades" replace />} />
        <Route path="/actividades" element={<ObjetivosScreen />} />
        <Route path="/pareto" element={<ParetoScreen />} />
        <Route path="/sprint" element={<SprintScreen />} />
        <Route path="/asistente" element={<AsistenteScreen />} />
        <Route path="*" element={<Navigate to="/" replace />} />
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
