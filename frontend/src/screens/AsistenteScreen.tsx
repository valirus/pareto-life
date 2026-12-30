import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type {
  ApplyResponse,
  ChatResponse,
  ConstraintPatch,
  SimulateResponse,
  Sprint,
} from "../api/types";
import DiffTable from "../components/DiffTable";
import PatchViewer from "../components/PatchViewer";

interface ChatItem {
  id: number;
  role: "user" | "assistant";
  content: string;
  patch?: ConstraintPatch | null;
  patchId?: number | null;
  simulation?: SimulateResponse | null;
  appliedSprintId?: number | null;
  error?: string | null;
  confirming?: boolean;
  busy?: "simulate" | "apply" | null;
}

const SUGGESTIONS = [
  "Necesito más descanso esta semana",
  "Reduce Ocio a la mitad",
  "Tengo un trámite mañana de 10 a 12",
  "Tengo reunión el miércoles de 15:00 a 17:00",
];

function sprintOptionLabel(s: Sprint): string {
  if (s.label === "B") return "Plan ajustado";
  if (s.label === "IA") return "Ajustado con asistente";
  if (s.label) return s.label;
  return s.blocks_json && s.blocks_json.length > 0 ? "Plan actual" : "Borrador";
}

function extractWarnings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object" && "message" in item) {
        const msg = (item as Record<string, unknown>).message;
        return typeof msg === "string" ? msg : JSON.stringify(item);
      }
      return String(item);
    })
    .filter(Boolean);
}

export default function AsistenteScreen() {
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [sprintId, setSprintId] = useState<string>("");
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const nextId = useRef(1);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        const sprintList = await apiRequest<Sprint[]>("/api/sprints");
        if (cancelled) return;
        setSprints(sprintList);
        const withPlan = sprintList.find((s) => s.blocks_json && s.blocks_json.length > 0);
        if (withPlan) setSprintId(String(withPlan.id));
      } catch (err) {
        if (!cancelled) setPageError(errorMessage(err));
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateMessage = (id: number, updater: (item: ChatItem) => ChatItem) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)));
  };

  const sendMessage = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setPageError(null);
    const userItem: ChatItem = { id: nextId.current++, role: "user", content: text };
    setMessages((prev) => [...prev, userItem]);
    setInput("");
    setSending(true);
    try {
      const body: { message: string; sprint_id?: number } = { message: text };
      if (sprintId !== "") body.sprint_id = Number(sprintId);
      const response = await apiRequest<ChatResponse>("/api/ai/chat", {
        method: "POST",
        body,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: nextId.current++,
          role: "assistant",
          content: response.reply,
          patch: response.patch,
          patchId: response.patch_id,
          simulation: null,
          appliedSprintId: null,
          error: null,
          confirming: false,
          busy: null,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId.current++,
          role: "assistant",
          content: "No pude procesar tu mensaje.",
          error: errorMessage(err),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const simulate = async (item: ChatItem) => {
    if (!item.patchId || item.busy) return;
    updateMessage(item.id, (m) => ({ ...m, busy: "simulate", error: null }));
    try {
      const out = await apiRequest<SimulateResponse>(
        `/api/ai/patches/${item.patchId}/simulate`,
        { method: "POST", body: { confirm: false } },
      );
      updateMessage(item.id, (m) => ({ ...m, simulation: out, busy: null }));
    } catch (err) {
      updateMessage(item.id, (m) => ({ ...m, error: errorMessage(err), busy: null }));
    }
  };

  const applyPatch = async (item: ChatItem) => {
    if (!item.patchId || item.busy) return;
    updateMessage(item.id, (m) => ({ ...m, busy: "apply", error: null }));
    try {
      const out = await apiRequest<ApplyResponse>(`/api/ai/patches/${item.patchId}/apply`, {
        method: "POST",
        body: { confirm: true },
      });
      updateMessage(item.id, (m) => ({
        ...m,
        appliedSprintId: out.sprint_id,
        confirming: false,
        busy: null,
      }));
      try {
        const list = await apiRequest<Sprint[]>("/api/sprints");
        setSprints(list);
      } catch {
        /* cambio ya guardado */
      }
      setSprintId(String(out.sprint_id));
    } catch (err) {
      updateMessage(item.id, (m) => ({
        ...m,
        error: errorMessage(err),
        confirming: false,
        busy: null,
      }));
    }
  };

  const renderSimulation = (item: ChatItem) => {
    const sim = item.simulation;
    if (!sim) return null;
    const summary = sim.plan_b_summary;
    const summaryError = typeof summary.error === "string" ? summary.error : null;
    const energyRelaxed = Boolean(summary.energy_relaxed);
    const warnings = extractWarnings(summary.warnings);

    return (
      <div className="simulation-box" aria-label="Vista previa de cambios">
        <div className="simulation-box__head">
          <span className="label">Vista previa</span>
          <span className={`badge ${sim.feasible ? "badge--ok" : "badge--danger"}`}>
            {sim.feasible ? "Cabe en tu semana" : "No cabe sin ajustes"}
          </span>
        </div>
        {summaryError && (
          <div className="notice notice--error" role="alert">
            {summaryError}
          </div>
        )}
        {energyRelaxed && (
          <div className="notice notice--warn" role="status">
            Algunas actividades se movieron a otro momento del día para hacer espacio.
          </div>
        )}
        {warnings.length > 0 && (
          <div className="notice notice--warn" role="status">
            <ul className="warning-list" style={{ marginTop: 0 }}>
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        <DiffTable
          rows={sim.diff_preview}
          planALabel="Actual"
          planBLabel="Nuevo"
          emptyLabel="Tus horas semanales se mantienen iguales."
        />
      </div>
    );
  };

  const renderAssistantMessage = (item: ChatItem) => (
    <div key={item.id} className="msg msg--assistant">
      <div className="msg__meta">
        <span className="msg__author">Asistente</span>
      </div>
      <p className="msg__content" style={{ whiteSpace: "pre-line" }}>{item.content}</p>
      {item.error && (
        <div className="notice notice--error" role="alert" style={{ marginTop: "var(--space-3)" }}>
          {item.error}
        </div>
      )}
      {item.patch && (
        <div className="msg__patch">
          <PatchViewer patch={item.patch} />
          {renderSimulation(item)}
          {item.appliedSprintId ? (
            <div className="notice notice--ok" role="status">
              Horario actualizado.{" "}
              <Link to={`/sprint?sprint=${item.appliedSprintId}`}>
                Ver mi calendario →
              </Link>
            </div>
          ) : (
            <>
              <div className="patch-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={item.busy !== null && item.busy !== undefined}
                  onClick={() => void simulate(item)}
                >
                  {item.busy === "simulate" ? "Calculando vista previa…" : "Ver vista previa"}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={
                    (item.busy !== null && item.busy !== undefined) ||
                    (item.simulation !== null &&
                      item.simulation !== undefined &&
                      !item.simulation.feasible)
                  }
                  onClick={() => updateMessage(item.id, (m) => ({ ...m, confirming: true }))}
                >
                  Aplicar cambios
                </button>
              </div>
              {item.simulation && !item.simulation.feasible && (
                <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                  Este ajuste excede tu tiempo disponible. Prueba pidiendo menos horas o quitando otra actividad.
                </p>
              )}
              {item.confirming && (
                <div className="confirm-box" role="group" aria-label="Confirmar cambios">
                  <p>
                    <strong>¿Aplicar estos cambios?</strong> Se actualizarán tus actividades y se creará un nuevo horario.
                  </p>
                  <div className="patch-actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={item.busy === "apply"}
                      onClick={() => void applyPatch(item)}
                    >
                      {item.busy === "apply" ? "Aplicando…" : "Confirmar"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      disabled={item.busy === "apply"}
                      onClick={() => updateMessage(item.id, (m) => ({ ...m, confirming: false }))}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <main className="page-shell">
      <div className="page-head">
        <div>
          <h1>Asistente</h1>
          <p className="lede">
            Cuéntame qué cambió en tu semana. Te mostraré la propuesta y solo se aplica si la confirmas.
          </p>
        </div>
        {sprints.length > 1 && (
          <div className="field" style={{ minWidth: 220 }}>
            <label htmlFor="assistant-sprint">Horario a ajustar</label>
            <select
              id="assistant-sprint"
              value={sprintId}
              onChange={(e) => setSprintId(e.target.value)}
            >
              {sprints.map((s) => (
                <option key={s.id} value={s.id}>
                  {sprintOptionLabel(s)} · {s.start_date}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {pageError && (
        <div className="notice notice--error" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {pageError}
        </div>
      )}

      <div className="chat-thread" role="log" aria-live="polite" aria-label="Conversación con el asistente">
        {messages.length === 0 && (
          <div className="chat-empty">
            <h3>¿Qué quieres ajustar hoy?</h3>
            <p className="muted" style={{ marginTop: 6, marginBottom: 14 }}>
              Puedes agregar eventos urgentes, cambiar horas o subir la prioridad de una actividad.
            </p>
            <div className="composer__prompts">
              {SUGGESTIONS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="chip"
                  disabled={sending}
                  onClick={() => {
                    setInput(prompt);
                    textareaRef.current?.focus();
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((item) =>
          item.role === "user" ? (
            <div key={item.id} className="msg msg--user">
              <div className="msg__meta">
                <span className="msg__author">Tú</span>
              </div>
              <p className="msg__content" style={{ whiteSpace: "pre-line" }}>{item.content}</p>
            </div>
          ) : (
            renderAssistantMessage(item)
          ),
        )}
        {sending && (
          <div className="msg msg--assistant msg--pending" aria-busy="true">
            <div className="msg__meta">
              <span className="msg__author">Asistente</span>
            </div>
            <p className="muted">Pensando propuesta…</p>
          </div>
        )}
      </div>

      <form className="composer" onSubmit={(e) => void sendMessage(e)}>
        <label className="label" htmlFor="assistant-input">
          Tu mensaje
        </label>
        <textarea
          id="assistant-input"
          ref={textareaRef}
          rows={2}
          maxLength={4000}
          placeholder="Ej. Tengo un parcial el jueves de 2 a 4pm, o sube Dormir a 56 horas semanales…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (!sending && input.trim()) e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="composer__foot">
          <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
            Enter para enviar · Shift+Enter para nueva línea
          </span>
          <button type="submit" className="btn btn--primary" disabled={sending || !input.trim()}>
            {sending ? "Enviando…" : "Enviar"}
          </button>
        </div>
      </form>
    </main>
  );
}
