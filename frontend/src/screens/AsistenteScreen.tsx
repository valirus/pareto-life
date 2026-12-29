import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { apiRequest, errorMessage } from "../api/client";
import type {
  ApplyResponse,
  ChatResponse,
  ConstraintPatch,
  ProviderOut,
  SimulateResponse,
  Sprint,
} from "../api/types";
import DiffTable from "../components/DiffTable";
import PatchViewer from "../components/PatchViewer";
import { formatNumber } from "../lib/format";

interface ChatItem {
  id: number;
  role: "user" | "assistant";
  content: string;
  patch?: ConstraintPatch | null;
  patchId?: number | null;
  provider?: string;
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
  "Tengo reunión el miércoles de 15:00 a 17:00",
];

function patchOpLabel(item: ChatItem): string {
  return item.patch ? item.patch.intent : "Propuesta";
}

function sprintOptionLabel(s: Sprint): string {
  if (s.label === "B") return "Plan B";
  if (s.label === "IA") return "Plan IA";
  if (s.label) return s.label;
  return s.blocks_json && s.blocks_json.length > 0 ? "Plan A" : "Borrador";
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
  const [providers, setProviders] = useState<ProviderOut | null>(null);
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
        const [providerOut, sprintList] = await Promise.all([
          apiRequest<ProviderOut>("/api/ai/providers"),
          apiRequest<Sprint[]>("/api/sprints"),
        ]);
        if (cancelled) return;
        setProviders(providerOut);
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
          provider: response.provider,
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
        /* el resultado aplicado ya está confirmado */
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
    const nBlocks = typeof summary.n_blocks === "number" ? summary.n_blocks : null;
    const capacityMin = typeof summary.capacity_min === "number" ? summary.capacity_min : null;
    const loss = typeof summary.utility_loss_total === "number" ? summary.utility_loss_total : null;
    const warnings = extractWarnings(summary.warnings);

    return (
      <div className="simulation-box" aria-label="Resultado de la simulación">
        <div className="simulation-box__head">
          <span className="label">Simulación Plan B</span>
          <span className={`badge ${sim.feasible ? "badge--ok" : "badge--danger"}`}>
            {sim.feasible ? "Factible" : "No factible"}
          </span>
        </div>
        {summaryError && (
          <div className="notice notice--error" role="alert">
            {summaryError}
          </div>
        )}
        <dl className="stat-strip stat-strip--compact">
          {capacityMin !== null && (
            <div>
              <dt>Capacidad</dt>
              <dd className="num">{formatNumber(capacityMin)} min/sem</dd>
            </div>
          )}
          {loss !== null && (
            <div>
              <dt>Pérdida utilidad</dt>
              <dd className="num">{formatNumber(loss, 1)}</dd>
            </div>
          )}
          {nBlocks !== null && (
            <div>
              <dt>Bloques</dt>
              <dd className="num">{nBlocks}</dd>
            </div>
          )}
          <div>
            <dt>Energía</dt>
            <dd>{energyRelaxed ? "Relajada" : "Respetada"}</dd>
          </div>
        </dl>
        {energyRelaxed && (
          <div className="notice notice--warn" role="status">
            El Plan B relaja las preferencias de energía para poder caber en el calendario.
          </div>
        )}
        {warnings.length > 0 && (
          <div className="notice notice--warn" role="status">
            <strong>Avisos:</strong>
            <ul className="warning-list">
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        <DiffTable
          rows={sim.diff_preview}
          caption="Diff previsto: Plan A vs Plan B"
          emptyLabel="Sin cambios de asignación entre planes."
        />
      </div>
    );
  };

  const renderAssistantMessage = (item: ChatItem) => (
    <div key={item.id} className="msg msg--assistant">
      <div className="msg__meta">
        <span className="msg__author">Asistente</span>
        {item.provider && (
          <span className={`badge ${item.provider === "offline" ? "badge--neutral" : "badge--ok"}`}>
            {item.provider === "offline" ? "offline" : item.provider}
          </span>
        )}
        {item.patch && <span className="msg__intent">{patchOpLabel(item)}</span>}
      </div>
      <p className="msg__content">{item.content}</p>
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
              Cambios aplicados.{" "}
              <Link to={`/sprint?sprint=${item.appliedSprintId}`}>
                Ver plan actualizado (sprint #{item.appliedSprintId}) →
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
                  {item.busy === "simulate" ? "Simulando…" : "Simular Plan B"}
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
                  Aplicar cambio
                </button>
              </div>
              {item.simulation && !item.simulation.feasible && (
                <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                  No puedes aplicar este patch mientras la simulación no sea factible.
                </p>
              )}
              {item.confirming && (
                <div className="confirm-box" role="group" aria-label="Confirmar aplicación del patch">
                  <p>
                    <strong>¿Confirmas aplicar este cambio?</strong> Se modificarán tus restricciones
                    guardadas y se generará un plan nuevo. Esta acción no se puede deshacer.
                  </p>
                  <div className="patch-actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={item.busy === "apply"}
                      onClick={() => void applyPatch(item)}
                    >
                      {item.busy === "apply" ? "Aplicando y recalculando…" : "Confirmar y aplicar"}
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
          <div className="page-head__eyebrow">04 — Asistente IA</div>
          <h1>Re-planifica conversando</h1>
          <p className="lede">
            Describe un imprevisto o un cambio de prioridades. El asistente propone un patch de
            restricciones validado; el servidor simula el Plan B y solo aplica si confirmas.
          </p>
        </div>
        <div className="provider-badge">
          <span className="label">Proveedor activo</span>
          <span
            className={`badge ${providers?.active === "offline" || !providers ? "badge--neutral" : "badge--ok"}`}
          >
            {providers
              ? providers.active === "offline"
                ? "offline determinista"
                : providers.active
              : "cargando…"}
          </span>
        </div>
      </div>

      {pageError && (
        <div className="notice notice--error" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {pageError}
        </div>
      )}

      <div className="assistant-context">
        <div className="field field--inline">
          <label htmlFor="assistant-sprint">Sprint de contexto</label>
          <select
            id="assistant-sprint"
            value={sprintId}
            onChange={(e) => setSprintId(e.target.value)}
          >
            <option value="">Sin sprint (borrador)</option>
            {sprints.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.id} · {sprintOptionLabel(s)} · {s.start_date}
              </option>
            ))}
          </select>
        </div>
        <p className="muted assistant-context__note">
          El asistente nunca asigna minutos finales: solo cambia restricciones. La asignación, los
          bloques y el diff los calcula el optimizador.
        </p>
      </div>

      <div className="chat-thread" role="log" aria-live="polite" aria-label="Conversación con el asistente">
        {messages.length === 0 && (
          <div className="chat-empty">
            <h3>Empieza con un cambio concreto</h3>
            <p className="muted">
              Ejemplos de lo que entiende el asistente en modo offline o con proveedor LLM:
            </p>
            <ul className="chat-examples">
              <li>“Necesito más descanso” → amplía la banda de descanso.</li>
              <li>“Menos Ocio” → reduce la banda semanal de Ocio.</li>
              <li>“Olvidé un trámite mañana de 10 a 12” → bloquea un evento urgente en el calendario.</li>
              <li>“Tengo reunión el miércoles de 15:00 a 17:00” → fija el evento en el día exacto.</li>
            </ul>
          </div>
        )}
        {messages.map((item) =>
          item.role === "user" ? (
            <div key={item.id} className="msg msg--user">
              <div className="msg__meta">
                <span className="msg__author">Tú</span>
              </div>
              <p className="msg__content">{item.content}</p>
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
            <p className="muted">Interpretando tu mensaje…</p>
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
        <label className="label" htmlFor="assistant-input">
          Tu mensaje
        </label>
        <textarea
          id="assistant-input"
          ref={textareaRef}
          rows={2}
          maxLength={4000}
          placeholder="Ej. Necesito más descanso, tengo trámite el martes de 10 a 12…"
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
          <span className="muted mono" style={{ fontSize: "var(--text-xs)" }}>
            {input.length} / 4000 · Enter envía · Shift+Enter salto de línea
          </span>
          <button type="submit" className="btn btn--primary" disabled={sending || !input.trim()}>
            {sending ? "Enviando…" : "Enviar"}
          </button>
        </div>
      </form>
    </main>
  );
}
