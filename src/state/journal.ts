import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { atomic, read } from "./checkpoint.js";
import type { Checkpoint, ApprovalItem, JournalEvent, Task } from "../types.js";
export function redact(value: string) {
  let s = value;
  for (const [k, v] of Object.entries(process.env))
    if (v && v.length > 5 && /TOKEN|PASSWORD|SECRET|API_KEY/.test(k))
      s = s.replaceAll(v, "[redacted]");
  return s
    .replace(
      /(?:bearer\s+|(?:token|password|secret|api_key)\s*[:=]\s*|gh[pousr]_|github_pat_|squ_)[^\s,]+/gi,
      "[redacted]",
    )
    .replace(/[\r\n]/g, " ")
    .slice(0, 1000);
}
export const approvals = "runs/approvals.json";
export function log(
  c: Checkpoint,
  event: string,
  detail = "",
  usage?: { tokens?: number; cost?: number },
) {
  mkdirSync("runs", { recursive: true });
  const row: JournalEvent = {
    at: new Date().toISOString(),
    shift: c.shift,
    cycle: c.cycle,
    task: c.active,
    event,
    step: c.step,
    detail: redact(detail),
    ...usage,
  };
  const line = [
    row.at,
    c.shift,
    c.cycle,
    c.active ?? "-",
    c.step,
    event,
    row.detail,
  ].join(" ");
  appendFileSync("runs/night-shift.jsonl", JSON.stringify(row) + "\n", {
    flush: true,
  });
  appendFileSync("runs/night-shift.log", line + "\n", { flush: true });
  console.log(line);
}
export function queue(c: Checkpoint, t: Task, reason: string) {
  t.status = "PENDING_APPROVAL";
  t.reason = redact(reason);
  const list = read<ApprovalItem[]>(approvals, []);
  if (
    !list.some(
      (a) => a.shift === c.shift && a.id === t.id && a.reason === t.reason,
    )
  )
    list.push({
      at: new Date().toISOString(),
      shift: c.shift,
      id: t.id,
      status: t.status,
      file: redact(t.file),
      reason: t.reason,
    });
  atomic(approvals, list);
  log(c, t.status, t.file + " " + reason);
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
