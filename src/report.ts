import { readFileSync, writeFileSync } from "node:fs";
import { read } from "./state/checkpoint.js";
import { approvals } from "./state/journal.js";
import type { JournalEvent, ApprovalItem } from "./types.js";
async function summary(counts: string) {
  const model = process.env.GEMMA_MODEL;
  if (!model?.startsWith("gemma")) return "";
  try {
    const res = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        model,
        think: false,
        stream: false,
        options: { num_predict: 40 },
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
export async function report() {
  const rows = readFileSync("runs/night-shift.jsonl", "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as JournalEvent);
  const shift = rows.at(-1)?.shift;
  const events = rows.filter((r) => r.shift === shift);
  const items = read<ApprovalItem[]>(approvals, []).filter(
    (a) => a.shift === shift,
  );
  const verified = new Set(
    events.filter((e) => e.event === "VERIFIED").map((e) => e.task),
  );
  const counts =
    verified.size + " verified drafts, " + items.length + " approvals";
  const result = events.filter((e) => e.event === "TIRION_RESULT");
  function total(key: "cost" | "tokens") {
    if (
      !result.length ||
      result.length !==
        events.filter((e) => e.event === "TIRION_CALL").length ||
      result.some((e) => e[key] === undefined)
    )
      return "unavailable";
    return result.reduce((n, e) => n + (e[key] ?? 0), 0);
  }
  function section(title: string, kinds: string[]) {
    const lines = events
      .filter((e) => kinds.includes(e.event))
      .map((e) => "- " + [e.at, e.task, e.event, e.detail].join(" "));
    return ["## " + title, ...(lines.length ? lines : ["None recorded."]), ""];
  }
  const handover = [
    "# ShiftGuard morning report",
    "",
    counts,
    "Recorded span (minutes) " +
      (
        (Date.parse(events.at(-1)!.at) - Date.parse(events[0]!.at)) /
        60000
      ).toFixed(1),
    "Cycles observed " +
      new Set(events.filter((e) => e.event === "CYCLE").map((e) => e.cycle))
        .size,
    "Shift " + shift,
    "First event " + events[0]?.at,
    "Last event " + events.at(-1)?.at,
    "Status " +
      (events.some((e) => e.event === "FINISHED") ? "finished" : "incomplete"),
    "Tokens " + total("tokens") + " · USD " + total("cost"),
    await summary(counts),
    "",
    ...section("Verified draft PRs", ["VERIFIED"]),
    ...section("Failures and reversions", [
      "FAILURE",
      "REVERTED",
      "CYCLE_ERROR",
    ]),
    "## Decisions needed",
    ...items.map(
      (a) => "- " + a.at + " " + a.id + " " + a.file + " " + a.reason,
    ),
    "",
    ...section("Recovery", ["RECOVERY"]),
    ...section("SonarQube", ["SONAR_MAIN", "SONAR_PR"]),
    ...section("Cycles and local checks", [
      "CYCLE",
      "CHECK",
      "NO_ACTIONABLE_TASKS",
    ]),
  ];
  writeFileSync("runs/morning-report.md", handover.join("\n"));
  console.log("runs/morning-report.md");
}
