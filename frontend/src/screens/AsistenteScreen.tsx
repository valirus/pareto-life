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
import { formatHoursPerWeek } from "../lib/format";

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

const QUICK_PROMPTS = [
  "Necesito más descanso",
  "Menos Ocio",
  "Olvidé un trámite mañana de 10 a 12",
];

function sprintShortLabel(sprint: Sprint): string {
  if (sprint.label === "B") return "Plan B";
  if (sprint.label === "IA") return "Ajustado con asistente";
  if (sprint.blocks_json && sprint.blocks_json.length > 0) return "Plan principal";
  return "Borrador";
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
          content: "No pude interpretar tu solicitud en este momento.",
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
        /* El cambio ya quedó guardado */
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
    const capacityMin = typeof summary.capacity_min === "number" ? summary.capacity_min : null;
    const changedCount = sim.diff_preview.filter((r) => r.delta_min !== 0).length;

    return (
      <div className="simulation-box" aria-label="Vista previa del nuevo plan">
        <div className="simulation-box__head">
          <span className="label">Vista previa del cambio</span>
          <span className={`badge ${sim.feasible ? "badge--ok" : "badge--danger"}`}>
            {sim.feasible ? "Viable" : "No cabe en tu semana"}
          </span>
        </div>

        {summaryError && (
          <div className="notice notice--error" role="alert">
            {summaryError}
          </div>
        )}

        <dl className="stat-strip">
          {capacityMin !== null && (
            <div>
              <dt>Capacidad semanal</dt>
              <dd className="num">{formatHoursPerWeek(capacityMin)}</dd>
            </div>
          )}
          <div>
            <dt>Actividades con cambio</dt>
            <dd className="num">{changedCount}</dd>
          </div>
          <div>
            <dt>Franjas ideales</dt>
            <dd>{energyRelaxed ? "Reacomodadas" : "Respetadas"}</dd>
          </div>
        </dl>

        {energyRelaxed && (
          <div className="notice notice--warn" role="status">
            Algunos bloques se moverían fuera de su franja ideal para hacer espacio al cambio.
          </div>
        )}

        <DiffTable
          rows={sim.diff_preview}
          planALabel="Plan actual"
          planBLabel="Con cambio"
          caption="Cómo cambiarían tus horas semanales"
          emptyLabel="No habría cambios en tus horas semanales."
        />
      </div>
    );
  };

  return (
    <main className="page-shell">
      <div className="assistant-shell">
        <div className="page-head" style={{ marginBottom: 0 }}>
          <div>
            <div className="page-head__eyebrow">Asistente opcional</div>
            <h1>Ajusta tu plan escribiendo</h1>
            <p className="lede">
              Cuéntame qué cambió esta semana. Te mostraré la propuesta en lenguaje claro para que
              puedas previsualizarla y decidir si aplicarla.
            </p>
          </div>

          {sprints.length > 0 && (
            <div className="field" style={{ minWidth: 220 }}>
              <label htmlFor="assistant-sprint">Plan sobre el que trabajamos</label>
              <select
                id="assistant-sprint"
                value={sprintId}
                onChange={(e) => setSprintId(e.target.value)}
              >
                <option value="">Solo ajustar metas</option>
                {sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {sprintShortLabel(s)} · {s.start_date}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {pageError && (
          <div className="notice notice--error" role="alert">
            {pageError}
          </div>
        )}

        <div className="chat-thread" role="log" aria-live="polite" aria-label="Conversación">
          {messages.length === 0 && (
            <div className="chat-empty">
              <h3>¿Qué quieres cambiar?</h3>
              <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                Puedes pedir ajustes con tus propias palabras o probar una de estas ideas:
              </p>
              <ul className="chat-examples">
                <li>“Necesito más descanso” — amplía tus horas de recuperación.</li>
                <li>“Menos Ocio” — libera espacio para tus prioridades principales.</li>
                <li>“Olvidé un trámite mañana de 10 a 12” — bloquea ese horario y reordena el resto.</li>
              </ul>
            </div>
          )}

          {messages.map((item) =>
            item.role === "user" ? (
              <div key={item.id} className="msg msg--user">
                <div className="msg__bubble">{item.content}</div>
              </div>
            ) : (
              <div key={item.id} className="msg msg--assistant">
                <span className="msg__meta">Asistente</span>
                <div className="msg__bubble">
                  <p>{item.content}</p>

                  {item.error && (
                    <div
                      className="notice notice--error"
                      role="alert"
                      style={{ marginTop: "var(--space-3)" }}
                    >
                      {item.error}
                    </div>
                  )}

                  {item.patch && (
                    <>
                      <PatchViewer patch={item.patch} />
                      {renderSimulation(item)}

                      {item.appliedSprintId ? (
                        <div
                          className="notice notice--ok"
                          role="status"
                          style={{ marginTop: "var(--space-3)" }}
                        >
                          <span>Cambios aplicados y horario actualizado.</span>
                          <Link
                            to={`/sprint?sprint=${item.appliedSprintId}`}
                            className="btn btn--primary btn--sm"
                          >
                            Ver mi horario →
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
                              {item.busy === "simulate" ? "Calculando…" : "Previsualizar cambio"}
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
                              onClick={() =>
                                updateMessage(item.id, (m) => ({ ...m, confirming: true }))
                              }
                            >
                              Aplicar cambio
                            </button>
                          </div>

                          {item.simulation && !item.simulation.feasible && (
                            <p
                              className="muted"
                              style={{ fontSize: "var(--text-xs)", marginTop: 8 }}
                            >
                              Esta propuesta excede tu tiempo disponible. Prueba ajustando menos
                              horas.
                            </p>
                          )}

                          {item.confirming && (
                            <div
                              className="confirm-box"
                              role="group"
                              aria-label="Confirmar cambio"
                            >
                              <p style={{ marginBottom: "var(--space-3)" }}>
                                <strong>¿Confirmas aplicar estos cambios?</strong> Actualizaremos
                                tus metas guardadas y crearemos una nueva versión de tu horario.
                              </p>
                              <div className="patch-actions" style={{ marginTop: 0 }}>
                                <button
                                  type="button"
                                  className="btn btn--primary btn--sm"
                                  disabled={item.busy === "apply"}
                                  onClick={() => void applyPatch(item)}
                                >
                                  {item.busy === "apply" ? "Aplicando…" : "Confirmar y aplicar"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  disabled={item.busy === "apply"}
                                  onClick={() =>
                                    updateMessage(item.id, (m) => ({ ...m, confirming: false }))
                                  }
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            ),
          )}

          {sending && (
            <div className="msg msg--assistant" aria-busy="true">
              <span className="msg__meta">Asistente</span>
              <div className="msg__bubble">
                <p className="muted">Preparando una propuesta…</p>
              </div>
            </div>
          )}
        </div>

        <form className="composer" onSubmit={(e) => void sendMessage(e)}>
          <div className="composer__prompts">
            {QUICK_PROMPTS.map((prompt) => (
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

          <label className="sr-only" htmlFor="assistant-input">
            Escribe tu mensaje
          </label>
          <textarea
            id="assistant-input"
            ref={textareaRef}
            rows={2}
            maxLength={4000}
            placeholder="Ej. Necesito más descanso o tengo una reunión mañana de 10 a 12…"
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
              Pulsa Enter para enviar · Shift+Enter para nueva línea
            </span>
            <button type="submit" className="btn btn--primary" disabled={sending || !input.trim()}>
              {sending ? "Enviando…" : "Enviar"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
