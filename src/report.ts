import { writeFileSync, renameSync } from "node:fs";
import { read } from "./state/checkpoint.js";
import { approvals, latestEvents } from "./state/journal.js";
import { buildDigest, sendDigest } from "./tools/notify.js";
import type { JournalEvent, ApprovalItem } from "./types.js";
async function summary(counts: string) {
  const model = process.env.GEMMA_MODEL;
  if (!model?.startsWith("gemma")) return "";
  try {
    const res = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model,
        think: false,
        stream: false,
        options: { num_predict: 64, num_ctx: 2048 },
        prompt:
          "Suggest a single next review action in plain English under 90 characters. Do not include numbers or claims. Aggregate data: " +
          counts,
      }),
    });
    const data = (await res.json()) as { response?: string };
    const line = data.response?.trim();
    return line && /^[A-Za-z ,.'-]{4,100}$/.test(line)
      ? "Local Gemma suggestion: " + line
      : "";
  } catch {
    return "";
  }
}

function total(events: JournalEvent[], key: "cost" | "tokens") {
  const results = events.filter((e) => e.event === "TIRION_RESULT");
  const calls = events.filter((e) => e.event === "TIRION_CALL");
  if (
    !results.length ||
    results.length !== calls.length ||
    results.some((e) => e[key] === undefined)
  )
    return "unavailable";
  return String(results.reduce((n, e) => n + (e[key] ?? 0), 0));
}
function plain(value: string) {
  return value.replaceAll(/[<>\x60[\]\\*_!|]/g, (s) => "\\" + s);
}
function format(row: JournalEvent) {
  const pr = row.detail.match(
    /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/,
  );
  const link = pr ? " [PR #" + pr[1] + "](" + pr[0] + ")" : "";
  const text = plain(pr ? row.detail.replace(pr[0], "").trim() : row.detail);
  return "- " + row.at + " · " + row.event + " · " + text + link;
}
function section(title: string, lines: string[]) {
  return [
    "## " + title,
    "",
    ...(lines.length ? lines : ["None recorded."]),
    "",
  ];
}
function handover(events: JournalEvent[], items: ApprovalItem[]) {
  const first = events[0]!;
  const last = events.at(-1)!;
  const of = (...kinds: string[]) =>
    events.filter((e) => kinds.includes(e.event));
  const drafts = of("VERIFIED");
  const counts =
    drafts.length +
    " verified drafts · " +
    of("REVERTED").length +
    " reverted · " +
    items.length +
    " awaiting review";
  const span = ((Date.parse(last.at) - Date.parse(first.at)) / 60000).toFixed(
    1,
  );
  const cycles = new Set(of("CYCLE").map((e) => e.cycle)).size;
  const status = last.event === "FINISHED" ? "Finished" : "Incomplete";
  const gate = of("SONAR_MAIN").at(-1)?.detail ?? "unavailable";
  const checks = of("CHECK");
  const passed = checks.filter((e) => e.detail.endsWith(" exit 0")).length;
  const usage =
    "Tokens " +
    total(events, "tokens") +
    " · Estimated USD " +
    total(events, "cost");
  const top = [
    "# Good morning from ShiftGuard",
    "",
    "**" + counts + "**",
    "",
    status +
      " · " +
      plain(of("START")[0]?.detail ?? "Unknown target") +
      " · " +
      cycles +
      " cycles · " +
      span +
      " minutes between first and last event",
    "",
    "Latest main gate **" +
      plain(gate) +
      "** · Local checks passed " +
      passed +
      "/" +
      checks.length +
      " · " +
      of("RECOVERY").length +
      " recoveries",
    "",
    usage,
    "",
  ];
  const details = [
    ...section("Drafts ready for your first coffee", drafts.map(format)),
    ...section(
      "Waiting for your call",
      items.map(
        (a) =>
          "- " +
          plain(a.file) +
          " · " +
          plain(a.reason) +
          " · " +
          a.at +
          " · " +
          a.id,
      ),
    ),
    ...section(
      "Failures and reversions",
      of("FAILURE", "REVERTED", "CYCLE_ERROR").map(format),
    ),
    ...section("Interruptions and restarts", of("RECOVERY").map(format)),
    "## Shift record",
    "",
    "Shift " + first.shift,
    "",
    first.at + " to " + last.at,
    "",
    "<details><summary>Cycles, local checks and SonarQube gates</summary>",
    "",
    ...of(
      "CYCLE",
      "CHECK",
      "SONAR_MAIN",
      "SONAR_DISCOVERY",
      "DRAFT",
      "SONAR_PR",
      "NO_ACTIONABLE_TASKS",
    ).map(format),
    "",
    "</details>",
    "",
  ];
  return { counts, top, details };
}
export async function report(notify = false) {
  const events = latestEvents();
  const shift = events.at(-1)?.shift;
  if (!shift) throw Error("No shift recorded");
  const items = read<ApprovalItem[]>(approvals, []).filter(
    (a) => a.shift === shift,
  );
  const { counts, top, details } = handover(events, items);
  const advice = await summary(counts);
  const lines = advice
    ? [...top, advice, "", ...details]
    : [...top, ...details];
  const path = "runs/morning-report.md";
  const temp = path + "." + process.pid;
  writeFileSync(temp, lines.join("\n"), { mode: 0o600, flush: true });
  renameSync(temp, path);
  console.log(path);
  if (notify) {
    const res = await sendDigest(buildDigest(events, items, advice));
    printNotify(res);
  }
}

function printNotify(res: Awaited<ReturnType<typeof sendDigest>>) {
  if (res.sent.length) console.log("Sent report to:", res.sent.join(", "));
  if (res.skipped.length)
    console.log("Skipped unconfigured:", res.skipped.join(", "));
  for (const f of res.failed)
    console.error("Failed " + f.channel + ":", f.error);
}

export async function sendMorningReport() {
  const events = latestEvents();
  const shift = events.at(-1)?.shift;
  if (!shift) throw Error("No shift recorded");
  const items = read<ApprovalItem[]>(approvals, []).filter(
    (a) => a.shift === shift,
  );
  const digest = buildDigest(events, items);
  const res = await sendDigest(digest);
  printNotify(res);
  if (res.failed.length) process.exitCode = 1;
}
