import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { read, statePath } from "./state/checkpoint.js";
import { approvals, redact } from "./state/journal.js";
import type { ApprovalItem, Checkpoint, JournalEvent } from "./types.js";
const assets = new Map<string, readonly [string, string]>([
  ["/desk", ["web/desk.html", "text/html; charset=utf-8"]],
  ["/desk/", ["web/desk.html", "text/html; charset=utf-8"]],
  ["/home.js", ["dist/web/home.js", "text/javascript; charset=utf-8"]],
  ["/elements.js", ["dist/web/elements.js", "text/javascript; charset=utf-8"]],
  ["/workspace.css", ["web/workspace.css", "text/css; charset=utf-8"]],
  ["/", ["web/index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["web/style.css", "text/css; charset=utf-8"]],
  ["/desk.js", ["dist/web/desk.js", "text/javascript; charset=utf-8"]],
  ["/mark.svg", ["web/mark.svg", "image/svg+xml"]],
  [
    "/jakarta.woff2",
    [
      "node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
      "font/woff2",
    ],
  ],
] as const);
const reportFile = "runs/morning-report.md";
function ownerAlive() {
  const pid = read<number>(".shiftguard/shift.lock", 0);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
export function latestEvents() {
  const path = "runs/night-shift.jsonl";
  if (!existsSync(path)) return [];
  const data = readFileSync(path, "utf8");
  const rows = data
    .slice(0, data.lastIndexOf("\n") + 1)
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as JournalEvent);
  const id = rows.at(-1)?.shift;
  return rows.filter((row) => row.shift === id);
}
function status(
  latest?: JournalEvent,
): "idle" | "finished" | "running" | "interrupted" {
  if (!latest) return "idle";
  if (latest.event === "FINISHED") return "finished";
  return ownerAlive() ? "running" : "interrupted";
}
function entry({ at, event, detail, task, cycle, step }: JournalEvent) {
  return { at, event, task, cycle, step, detail: redact(detail) };
}
function tasks(events: JournalEvent[], kind: string) {
  const result = new Map<string, ReturnType<typeof entry>>();
  for (const row of events)
    if (row.event === kind && row.task) result.set(row.task, entry(row));
  return [...result.values()];
}
export function buildDesk() {
  const rows = latestEvents();
  const last = rows.at(-1);
  const checkpoint = read<Checkpoint | undefined>(statePath, undefined);
  const mode = status(last);
  const gate = rows.findLast(
    (e) => e.event === "SONAR_PR" || e.event === "SONAR_MAIN",
  );
  const decisions = read<ApprovalItem[]>(approvals, []).filter(
    (item) => item.shift === last?.shift,
  );
  return {
    mode,
    file: checkpoint?.tasks.find((task) => task.id === checkpoint.active)?.file,
    repo: rows.find((e) => e.event === "START")?.detail,
    next:
      mode === "running" &&
      checkpoint?.shift === last?.shift &&
      checkpoint?.next &&
      checkpoint.next > Date.now()
        ? checkpoint.next
        : undefined,
    gate: gate?.detail,
    gateSource: gate?.event,
    cycles: new Set(rows.filter((e) => e.event === "CYCLE").map((e) => e.cycle))
      .size,
    reverted: tasks(rows, "REVERTED").length,
    activity: rows.slice(-100).reverse().map(entry),
    drafts: tasks(rows, "VERIFIED").reverse(),
    review: decisions
      .map((d) => ({
        at: d.at,
        file: redact(d.file),
        reason: redact(d.reason),
      }))
      .reverse(),
  };
}
export type ShiftView = ReturnType<typeof buildDesk>;
function serve(path: string, res: ServerResponse) {
  if (path === "/api/shift") {
    const body = JSON.stringify(buildDesk());
    res.writeHead(200, { "Content-Type": "application/json" }).end(body);
    return;
  }
  if (path === "/morning-report.md" && existsSync(reportFile)) {
    const body = readFileSync(reportFile, "utf8");
    const id = latestEvents().at(-1)?.shift;
    if (id && body.includes(id)) {
      res
        .writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": "attachment; filename=morning-report.md",
        })
        .end(body);
      return;
    }
  }
  const asset = assets.get(path);
  if (!asset) {
    res.writeHead(404).end();
    return;
  }
  const file = readFileSync(asset[0]);
  res.writeHead(200, { "Content-Type": asset[1] }).end(file);
}
function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Referrer-Policy", "no-referrer");
  const port = req.socket.localPort;
  if (
    req.method !== "GET" ||
    !["localhost:" + port, "127.0.0.1:" + port].includes(
      req.headers.host ?? "",
    ) ||
    req.headers["sec-fetch-site"] === "cross-site"
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    serve(req.url ?? "", res);
  } catch {
    res.writeHead(503).end("Shift data unavailable");
  }
}
export function deskServer() {
  return createServer(handler);
}
export function startDesk() {
  deskServer().listen(4317, "127.0.0.1", () =>
    console.log("ShiftGuard • http://127.0.0.1:4317"),
  );
}
