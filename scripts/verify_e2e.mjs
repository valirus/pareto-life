#!/usr/bin/env node
/**
 * pareto-life — Fase 11: verificación E2E con Playwright (chromium headless).
 *
 * Levanta backend (SQLite temporal + alembic upgrade head + uvicorn, AI_PROVIDER=offline)
 * y frontend (npm run build + vite preview), recorre el flujo completo de SPEC.md y
 * guarda capturas 1440x900 / 390x844 en verification/screenshots/.
 *
 * Falla si: hay >0 errores de consola/pageerror, overflow horizontal, o cualquier
 * aserción de flujo falla. Cierra siempre procesos y borra la BD temporal al terminar
 * (data/app.db nunca se toca).
 *
 * Uso:  node scripts/verify_e2e.mjs
 * Env:  E2E_SKIP_BUILD=1  -> reutiliza frontend/dist sin rebuild
 */
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FRONTEND = path.join(ROOT, "frontend");
const BACKEND = path.join(ROOT, "backend");
const SHOTS_DIR = path.join(ROOT, "verification", "screenshots");

const require = createRequire(path.join(FRONTEND, "package.json"));
const { chromium } = require("playwright");

// ---------------------------------------------------------------- harness ---
const results = [];
let currentLabel = "setup";

function log(msg) {
  console.log(`[e2e] ${msg}`);
}

function record(ok, name, detail = "") {
  results.push({ ok, name, detail, phase: currentLabel });
  const mark = ok ? "✔" : "✖";
  console.log(`  ${mark} ${name}${detail && !ok ? ` — ${detail}` : ""}`);
}

function assertOk(cond, name, detail = "") {
  record(Boolean(cond), name, detail);
  if (!cond) throw new Error(`${name}${detail ? ` — ${detail}` : ""}`);
  return true;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, timeoutMs, label, proc) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "sin respuesta";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok || res.status < 500) return;
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err.message;
    }
    if (proc && proc.exitCode !== null) {
      throw new Error(`${label} murió antes de estar listo (exit ${proc.exitCode}): ${lastErr}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${label} no respondió en ${timeoutMs} ms (${url}): ${lastErr}`);
}

function trackProcess(proc, name, buffers) {
  const chunks = { out: [], err: [] };
  if (proc.stdout) proc.stdout.on("data", (d) => chunks.out.push(d.toString()));
  if (proc.stderr) proc.stderr.on("data", (d) => chunks.err.push(d.toString()));
  buffers[name] = chunks;
  managed.push(proc);
  return proc;
}

const managed = [];
const procBuffers = {};

function killManaged() {
  for (const proc of managed) {
    try {
      proc.kill("SIGTERM");
    } catch {
      /* already dead */
    }
  }
}

// ------------------------------------------------------------- flow pieces ---
const PASSWORD = "E2E-pass-2026!";
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d–([01]?\d|2[0-3]):[0-5]\d( \+\d+d)?$/;

function attachTracking(page, label, consoleErrors) {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`[${label}] console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => consoleErrors.push(`[${label}] pageerror: ${err.message}`));
  page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
}

async function checkOverflow(page, name) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assertOk(
    dims.scrollWidth <= dims.innerWidth,
    `sin overflow horizontal (${name})`,
    `scrollWidth ${dims.scrollWidth} > innerWidth ${dims.innerWidth}`,
  );
}

async function shot(page, file) {
  await page.screenshot({ path: path.join(SHOTS_DIR, file) });
  screenshots.push(file);
  return file;
}

const screenshots = [];

/** Wait until the provider badge shows the real provider (not "cargando…"). */
async function waitForProviderBadge(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector(".provider-badge .badge");
      return Boolean(el) && !el.textContent.includes("cargando");
    },
    { timeout: 20000 },
  );
  return page.locator(".provider-badge .badge").innerText();
}

async function registerUser(page, feUrl, email) {
  await page.goto(`${feUrl}/auth`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".auth-layout", { timeout: 15000 });
  await page.getByRole("tab", { name: "Crear cuenta" }).click();
  await page.fill("#auth-email", email);
  await page.fill("#auth-password", PASSWORD);
  await page.fill("#auth-confirm", PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta y entrar" }).click();
  await page.waitForURL(/\/objetivos/, { timeout: 20000 });
  await page.waitForSelector(".site-header", { timeout: 20000 });
}

async function getToken(page) {
  return page.evaluate(() => window.localStorage.getItem("pareto_life_token"));
}

// ------------------------------------------------------------------- main ---
async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const emailA = `e2e-a-${stamp}@pareto.test`;
  const emailB = `e2e-b-${stamp}@pareto.test`;

  const bePort = await getFreePort();
  const fePort = await getFreePort();
  const feUrl = `http://127.0.0.1:${fePort}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pareto-e2e-"));
  const dbPath = path.join(tmpDir, "e2e.db");

  // 1) Build frontend -------------------------------------------------------
  currentLabel = "build";
  if (process.env.E2E_SKIP_BUILD) {
    log("E2E_SKIP_BUILD=1 → se reutiliza frontend/dist");
  } else {
    log(`npm run build (frontend, puerto API ${bePort})…`);
    const r = spawnSync("npm", ["run", "build"], { cwd: FRONTEND, stdio: "inherit" });
    if (r.status !== 0) throw new Error("npm run build falló — revisa la salida de tsc/vite arriba");
    log("build OK");
  }

  // 2) Backend: migración + uvicorn ----------------------------------------
  currentLabel = "backend";
  const backendEnv = {
    ...process.env,
    APP_ENV: "development",
    DATABASE_URL: `sqlite:///${dbPath}`,
    AI_PROVIDER: "offline",
    SECRET_KEY: "e2e-local-secret-key-0123456789abcdef0123456789",
    CORS_ORIGINS: `http://127.0.0.1:${fePort},http://localhost:${fePort}`,
  };
  log(`alembic upgrade head (SQLite temporal ${dbPath})…`);
  const mig = spawnSync(path.join(BACKEND, ".venv", "bin", "alembic"), ["upgrade", "head"], {
    cwd: BACKEND,
    env: backendEnv,
    encoding: "utf-8",
  });
  if (mig.status !== 0) {
    throw new Error(`alembic upgrade head falló:\n${mig.stdout || ""}\n${mig.stderr || ""}`);
  }
  log(`uvicorn en 127.0.0.1:${bePort} (AI_PROVIDER=offline)…`);
  const beProc = spawn(
    path.join(BACKEND, ".venv", "bin", "python"),
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(bePort)],
    { cwd: BACKEND, env: backendEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  trackProcess(beProc, "backend", procBuffers);
  await waitForHttp(`http://127.0.0.1:${bePort}/health`, 60000, "backend", beProc);
  log("backend listo");

  // 3) Frontend: vite preview ----------------------------------------------
  currentLabel = "frontend";
  log(`vite preview en ${feUrl} (proxy /api → ${bePort})…`);
  const feProc = spawn(
    path.join(FRONTEND, "node_modules", ".bin", "vite"),
    ["preview", "--port", String(fePort), "--strictPort", "--host", "127.0.0.1"],
    {
      cwd: FRONTEND,
      env: { ...process.env, PARETO_API_PORT: String(bePort) },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  trackProcess(feProc, "frontend", procBuffers);
  await waitForHttp(`${feUrl}/`, 60000, "frontend", feProc);
  log("frontend listo");

  // 4) Navegación -----------------------------------------------------------
  const consoleErrors = [];
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const screenshots = [];

  try {
    // --- Usuario A: flujo completo en 1440x900 ----------------------------
    currentLabel = "flujo-A-desktop";
    const ctxA = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: "America/Lima",
    });
    const pageA = await ctxA.newPage();
    attachTracking(pageA, "A", consoleErrors);

    // Pantalla de auth antes de registrarse
    await pageA.goto(`${feUrl}/auth`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".auth-layout", { timeout: 15000 });
    screenshots.push(await shot(pageA, "01-auth-1440x900.png"));
    await checkOverflow(pageA, "auth 1440x900");

    await registerUser(pageA, feUrl, emailA);
    assertOk(pageA.url().includes("/objetivos"), "registro usuario A → /objetivos", pageA.url());

    // Seed Primo + alerta roja de saturación
    await pageA.getByRole("button", { name: "Cargar ejemplo Primo" }).first().click();
    await pageA.waitForSelector(".notice--ok:has-text('Perfil Primo cargado')", { timeout: 30000 });
    await pageA.waitForSelector(".meter--danger", { timeout: 15000 });
    const meterFigure = await pageA.locator(".meter__figure").innerText();
    const meterVerdict = await pageA.locator(".meter__verdict").innerText();
    assertOk(meterFigure.includes("10,025"), "seed Primo: 10,025 min/sem en el medidor", meterFigure);
    assertOk(
      /excedes/.test(meterVerdict) && /953/.test(meterVerdict),
      "alerta roja de saturación (10,025 vs capacidad útil 9,072)",
      meterVerdict,
    );
    screenshots.push(await shot(pageA, "02-objetivos-1440x900.png"));
    await checkOverflow(pageA, "objetivos 1440x900");

    // Frontera de Pareto (sin JSON crudo)
    await pageA.goto(`${feUrl}/pareto`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".solution-chip", { timeout: 120000 });
    const nSolutions = await pageA.locator(".solution-chip").count();
    assertOk(nSolutions >= 3, `frontera de Pareto calculada (${nSolutions} puntos no dominados)`);
    const paretoText = await pageA.locator("main").innerText();
    assertOk(
      !paretoText.includes('"allocations"') &&
        !paretoText.includes('"axis_scores"') &&
        !paretoText.includes('"solver":'),
      "frontera sin JSON crudo al usuario",
    );
    await pageA.locator(".solution-chip").nth(1).click();
    await pageA.waitForSelector('.selected-panel h3:has-text("Punto 2")', { timeout: 10000 });
    assertOk(true, "selección de punto (Punto 2)");
    screenshots.push(await shot(pageA, "03-pareto-1440x900.png"));
    await checkOverflow(pageA, "pareto 1440x900");

    // Crear sprint de 14 días desde el punto elegido
    await pageA.getByRole("button", { name: "Crear sprint con este punto" }).click();
    const sprintNotice = pageA.locator('.selected-panel .notice--ok:has-text("creado"), .selected-panel .notice--error').first();
    await sprintNotice.waitFor({ state: "visible", timeout: 60000 });
    const noticeText = await sprintNotice.innerText();
    const sprintMatch = noticeText.match(/Sprint #(\d+) creado/);
    assertOk(Boolean(sprintMatch), "sprint de 14 días generado (CP-SAT)", noticeText);
    const sprintId = Number(sprintMatch[1]);

    await pageA.goto(`${feUrl}/sprint?sprint=${sprintId}`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".week-column", { timeout: 30000 });
    await pageA.getByRole("heading", { name: "Semana 1" }).waitFor({ timeout: 10000 });
    await pageA.getByRole("heading", { name: "Semana 2" }).waitFor({ timeout: 10000 });
    assertOk(true, "calendario agrupado Semana 1 / Semana 2");
    const dayCards = await pageA.locator(".day-card").count();
    assertOk(dayCards === 14, `14 días en el calendario (${dayCards} day-cards)`);

    // Horas reales: nunca >= 24 como "129:00"; Dormir cruza medianoche con +1d
    const blocks = await pageA.$$eval(".block-row", (rows) =>
      rows.map((r) => ({
        name: r.querySelector(".block-name")?.textContent?.trim() ?? "",
        time: r.querySelector(".block-time")?.textContent?.trim() ?? "",
      })),
    );
    assertOk(blocks.length > 0, "bloques renderizados en el calendario", `${blocks.length} bloques`);
    const badTimes = blocks.filter((b) => !TIME_RE.test(b.time));
    assertOk(
      badTimes.length === 0,
      "formato horario real HH:MM (horas < 24, nunca '129:00')",
      badTimes.slice(0, 5).map((b) => `${b.name}: ${b.time}`).join(" | "),
    );
    const dormir = blocks.filter((b) => b.name === "Dormir");
    assertOk(dormir.length >= 14, `Dormir tiene bloque por día (${dormir.length} bloques)`);
    const dormirBad = dormir.filter((b) => !TIME_RE.test(b.time));
    assertOk(dormirBad.length === 0, "formato horario de Dormir válido", dormirBad.map((b) => b.time).join(" | "));
    const dormirOvernight = dormir.filter((b) => b.time.includes("+1d"));
    assertOk(
      dormirOvernight.length > 0,
      `Dormir muestra '+1d' al cruzar medianoche (${dormirOvernight.length}/${dormir.length} bloques)`,
      dormir.map((b) => b.time).join(" | "),
    );
    screenshots.push(await shot(pageA, "04-sprint-1440x900.png"));
    await checkOverflow(pageA, "sprint 1440x900");

    // Descarga .ics: API (status 200 + RFC 5545) y botón UI (evento download)
    const tokenA = await getToken(pageA);
    assertOk(Boolean(tokenA), "token JWT de A presente en localStorage");
    const icsRes = await pageA.request.get(`${feUrl}/api/sprints/${sprintId}/export.ics`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assertOk(icsRes.status() === 200, `GET export.ics status 200 (obtenido ${icsRes.status()})`);
    const icsBody = await icsRes.text();
    assertOk(
      icsBody.includes("BEGIN:VCALENDAR") &&
        icsBody.includes("BEGIN:VEVENT") &&
        icsBody.includes("END:VEVENT"),
      ".ics contiene BEGIN:VCALENDAR / BEGIN:VEVENT / END:VEVENT",
    );
    assertOk(icsBody.includes("VTIMEZONE") && icsBody.includes("America/Lima"), ".ics con VTIMEZONE America/Lima");
    const dlPromise = pageA.waitForEvent("download", { timeout: 30000 });
    await pageA.getByRole("button", { name: "Descargar .ics" }).click();
    const dl = await dlPromise;
    const dlPath = await dl.path();
    const dlContent = fs.readFileSync(dlPath, "utf-8");
    assertOk(
      dlContent.includes("BEGIN:VCALENDAR") && dlContent.includes("BEGIN:VEVENT"),
      "descarga .ics desde la UI (blob) con VCALENDAR/VEVENT",
    );

    // Re-optimización urgente → Plan B + diff
    await pageA.getByRole("button", { name: "Simular crisis → Plan B" }).click();
    await pageA.waitForSelector(".crisis-result", { timeout: 180000 });
    const crisisHead = await pageA.locator(".crisis-result__head h3").innerText();
    assertOk(crisisHead.includes("Plan B generado"), "re-optimización urgente genera Plan B", crisisHead);
    const diffRows = await pageA.locator(".crisis-result .diff-table tbody tr").count();
    assertOk(diffRows >= 1, `tabla diff Plan A vs Plan B (${diffRows} filas)`);
    const crisisStats = await pageA.locator(".crisis-result .stat-strip").innerText();
    assertOk(crisisStats.includes("Capacidad nueva"), "diff muestra capacidad nueva tras la crisis", crisisStats);
    screenshots.push(await shot(pageA, "05-sprint-planb-1440x900.png"));
    await checkOverflow(pageA, "sprint plan B 1440x900");

    await pageA.locator(".crisis-result button", { hasText: "Abrir Plan B" }).first().click();
    await pageA.waitForSelector('.badge--accent:has-text("Plan B")', { timeout: 30000 });
    assertOk(true, "Plan B visible al abrirlo (badge 'Plan B')");

    // Asistente IA: badge proveedor + mensaje + PatchViewer offline
    await pageA.goto(`${feUrl}/asistente`, { waitUntil: "domcontentloaded" });
    const providerBadge = await waitForProviderBadge(pageA);
    assertOk(
      providerBadge.includes("offline"),
      `badge de proveedor activo visible (${providerBadge})`,
    );
    await pageA.fill("#assistant-input", "Necesito más descanso");
    await pageA.getByRole("button", { name: "Enviar" }).click();
    await pageA.waitForSelector(".msg--assistant .patch-viewer", { timeout: 60000 });
    const patchText = await pageA.locator(".msg--assistant .patch-viewer").first().innerText();
    assertOk(patchText.includes("Ajustar bandas"), "PatchViewer renderiza op set_band en offline", patchText);
    assertOk(patchText.includes("Dormir"), "PatchViewer apunta a Dormir (más descanso)", patchText);
    const msgBadge = await pageA.locator(".msg--assistant .msg__meta .badge").first().innerText();
    assertOk(msgBadge.includes("offline"), `mensaje asistente marcado provider=offline (${msgBadge})`, msgBadge);
    await pageA.getByRole("button", { name: "Simular Plan B" }).first().click();
    await pageA.waitForSelector(".simulation-box", { timeout: 180000 });
    const simBadge = await pageA.locator(".simulation-box__head .badge").innerText();
    assertOk(
      simBadge === "Factible" || simBadge === "No factible",
      `simulación Plan B del patch completada (${simBadge})`,
    );
    screenshots.push(await shot(pageA, "06-asistente-1440x900.png"));
    await checkOverflow(pageA, "asistente 1440x900");

    // --- Pasada móvil 390x844 (mismo estado de A) --------------------------
    currentLabel = "flujo-A-mobile";
    await pageA.setViewportSize({ width: 390, height: 844 });

    await pageA.goto(`${feUrl}/objetivos`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".meter", { timeout: 20000 });
    await checkOverflow(pageA, "objetivos 390x844");
    screenshots.push(await shot(pageA, "02-objetivos-390x844.png"));

    await pageA.goto(`${feUrl}/pareto`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".solution-chip", { timeout: 120000 });
    await checkOverflow(pageA, "pareto 390x844");
    screenshots.push(await shot(pageA, "03-pareto-390x844.png"));

    await pageA.goto(`${feUrl}/sprint`, { waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".day-card", { timeout: 30000 });
    await checkOverflow(pageA, "sprint 390x844");
    screenshots.push(await shot(pageA, "04-sprint-390x844.png"));

    await pageA.goto(`${feUrl}/asistente`, { waitUntil: "domcontentloaded" });
    await waitForProviderBadge(pageA);
    await checkOverflow(pageA, "asistente 390x844");
    screenshots.push(await shot(pageA, "06-asistente-390x844.png"));

    // Auth en móvil (contexto nuevo, sin sesión)
    const ctxMobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pageMobile = await ctxMobile.newPage();
    attachTracking(pageMobile, "mobile-auth", consoleErrors);
    await pageMobile.goto(`${feUrl}/auth`, { waitUntil: "domcontentloaded" });
    await pageMobile.waitForSelector(".auth-layout", { timeout: 15000 });
    await checkOverflow(pageMobile, "auth 390x844");
    screenshots.push(await shot(pageMobile, "01-auth-390x844.png"));
    await ctxMobile.close();

    // --- Usuario B: aislamiento --------------------------------------------
    currentLabel = "aislamiento-B";
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageB = await ctxB.newPage();
    attachTracking(pageB, "B", consoleErrors);
    await registerUser(pageB, feUrl, emailB);
    await pageB.waitForSelector(".empty h3:has-text('Aún no tienes actividades')", { timeout: 20000 });
    assertOk(true, "B arranca con datos propios vacíos (no ve actividades de A)");
    await pageB.goto(`${feUrl}/sprint`, { waitUntil: "domcontentloaded" });
    await pageB.waitForSelector(".empty h3:has-text('Todavía no tienes un sprint')", { timeout: 20000 });
    assertOk(true, "B no ve sprints de A (UI)");
    screenshots.push(await shot(pageB, "07-isolation-userB-1440x900.png"));
    await checkOverflow(pageB, "objetivos user B 1440x900");

    const tokenB = await getToken(pageB);
    const crossSprint = await pageB.request.get(`${feUrl}/api/sprints/${sprintId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assertOk(crossSprint.status() === 404, `API: B → sprint de A devuelve 404 (obtenido ${crossSprint.status()})`);
    const bSprints = await pageB.request.get(`${feUrl}/api/sprints`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const bSprintList = await bSprints.json();
    assertOk(
      bSprints.status() === 200 && Array.isArray(bSprintList) && bSprintList.length === 0,
      "API: lista de sprints de B vacía (aislamiento)",
      JSON.stringify(bSprintList).slice(0, 120),
    );
    const bActivities = await pageB.request.get(`${feUrl}/api/activities`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const bActList = await bActivities.json();
    assertOk(
      bActivities.status() === 200 && Array.isArray(bActList) && bActList.length === 0,
      "API: actividades de B vacías (no ve las de A)",
    );
    await ctxB.close();

    // --- Auditoría final de consola ----------------------------------------
    currentLabel = "consola";
    assertOk(
      consoleErrors.length === 0,
      "0 errores de consola / pageerror en toda la sesión",
      consoleErrors.slice(0, 10).join(" | "),
    );
  } finally {
    await browser.close().catch(() => {});
  }

  return { screenshots };
}

// ------------------------------------------------------------------ runner ---
async function run() {
  let fatal = null;
  try {
    await main();
  } catch (err) {
    fatal = err;
    console.error(`\n[e2e] FALLO: ${err.message}`);
  }
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log("\n──────── Resumen E2E (Fase 11) ────────");
  for (const r of results) {
    console.log(`  ${r.ok ? "✔" : "✖"} [${r.phase}] ${r.name}${r.detail && !r.ok ? ` — ${r.detail}` : ""}`);
  }
  console.log(`\n  Verificaciones: ${passed + failed} · OK: ${passed} · fallidas: ${failed}`);
  console.log(`  Capturas en verification/screenshots/ (${screenshots.length}):`);
  for (const s of screenshots) console.log(`    - ${s}`);
  if (fatal || failed > 0) {
    process.exitCode = 1;
    console.log("\n  E2E FALLO ✖");
  } else {
    console.log("\n  E2E OK ✔");
  }
}

process.on("SIGINT", () => {
  killManaged();
  process.exit(130);
});
process.on("SIGTERM", () => {
  killManaged();
  process.exit(143);
});

run()
  .catch((err) => {
    console.error(`\n[e2e] Error fatal: ${err.message}`);
    const be = procBuffers.backend;
    const fe = procBuffers.frontend;
    if (be?.err.length) console.error("[backend stderr tail]", be.err.join("").slice(-800));
    if (fe?.err.length) console.error("[frontend stderr tail]", fe.err.join("").slice(-800));
    process.exitCode = 1;
  })
  .finally(() => {
    killManaged();
    // Borrar BD temporal (best effort; los procesos ya fueron signalados)
    setTimeout(() => {
      try {
        for (const dir of fs.readdirSync(os.tmpdir())) {
          if (dir.startsWith("pareto-e2e-")) {
            fs.rmSync(path.join(os.tmpdir(), dir), { recursive: true, force: true });
          }
        }
      } catch {
        /* ignore */
      }
    }, 500);
  });