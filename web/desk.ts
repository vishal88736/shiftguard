import type { ShiftView } from "../src/desk.js";
import { get, text } from "./elements.js";
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const time = (at: string | number) => clock.format(new Date(at));
const states = {
  idle: "No shift yet",
  running: "On shift",
  finished: "Shift complete",
  interrupted: "Interrupted",
};
type Filter = "activity" | "drafts" | "review";
let filter: Filter = "activity";
let desk: ShiftView | undefined;
const rows = get("events");
const filters = document.querySelectorAll<HTMLButtonElement>("[data-filter]");
const notes = {
  activity: [
    "The desk is quiet.",
    "Start a shift to see agent handoffs, checks and decisions here.",
  ],
  drafts: [
    "No verified drafts yet.",
    "Drafts appear after local checks and the SonarQube gate pass.",
  ],
  review: [
    "Nothing waiting for approval.",
    "When a change needs human judgment, it will appear here.",
  ],
} as const;
const labels: Record<string, string> = {
  START: "Shift started",
  CYCLE: "Cycle started",
  HANDOFF: "Agent handoff",
  BEGIN: "Step started",
  COMPLETED: "Step completed",
  TIRION_CALL: "Tirion working",
  TIRION_RESULT: "Tirion result",
  CHECK: "Local check",
  SONAR_MAIN: "Main quality gate",
  SONAR_PR: "Draft quality gate",
  VERIFIED: "Draft verified",
  REVERTED: "Change reverted",
  FINISHED: "Shift complete",
  RECOVERY: "Recovered",
  DRAFT: "Draft created",
  FAILURE: "Repair failed",
  PENDING_APPROVAL: "Review required",
  NO_ACTIONABLE_TASKS: "No safe task this cycle",
  CYCLE_ERROR: "Cycle error",
  SONAR_DISCOVERY: "SonarQube findings",
  DISCOVERED: "New tasks",
  ALLOW: "Policy passed",
  LOCAL_VERIFIED: "Local checks passed",
  WORKTREE: "Worktree ready",
};
function empty(title: string, detail: string) {
  const li = document.createElement("li");
  li.className = "empty";
  const heading = document.createElement("strong");
  heading.textContent = title;
  li.append(heading, detail);
  rows.replaceChildren(li);
}
function line(at: string, label: string, detail: string) {
  const li = document.createElement("li");
  const stamp = document.createElement("time");
  stamp.dateTime = at;
  stamp.title = new Date(at).toLocaleString();
  stamp.textContent = time(at);
  const box = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = label;
  const message = document.createElement("span");
  message.textContent = detail;
  box.append(heading, message);
  const pr = detail.match(
    /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/,
  )?.[0];
  if (pr) {
    const link = document.createElement("a");
    link.href = pr;
    link.textContent = "Open draft #" + pr.split("/").at(-1);
    message.textContent = detail.replace(pr, "").trim();
    box.append(link);
  }
  li.append(stamp, box);
  return li;
}
function render() {
  if (!desk) {
    empty("Journal unavailable", "Refresh to reconnect to ShiftGuard.");
    return;
  }
  const records = desk[filter];
  if (!records.length) {
    const [title, detail] = notes[filter];
    empty(title, detail);
    return;
  }
  const list = records.map((r) =>
    "file" in r
      ? line(r.at, r.file, r.reason)
      : line(
          r.at,
          (labels[r.event] ?? r.event) + " · Cycle " + r.cycle,
          r.detail || r.step,
        ),
  );
  rows.replaceChildren(...list);
}
const stages = ["scout", "policy", "fixer", "verifier"];
function showJob(view?: ShiftView) {
  const latest = view?.activity.at(0);
  const working = view?.mode === "running" && !view.next;
  const active = working
    ? view.activity.find(
        (e) => e.event === "HANDOFF" && e.cycle === latest?.cycle,
      )?.detail
    : undefined;
  for (const stage of stages) {
    const item = get("stage-" + stage);
    if (stage === active) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  }
  if (!view) {
    text("current", "Connection lost");
    text("progress", "Refresh to reconnect.");
    return;
  }
  const progress = {
    idle: [
      "Ready for a shift",
      "Run npm run shift:start in your terminal to begin.",
    ],
    interrupted: [
      "Shift interrupted",
      "Restart the runner to resume from the last checkpoint.",
    ],
    finished: [
      "Shift complete",
      "Review the draft pull requests and decisions below.",
    ],
    running: ["Between cycles", "The next check is scheduled automatically."],
  };
  const [title, detail] = progress[view.mode];
  text(
    "current",
    working && latest ? (labels[latest.event] ?? latest.event) : title!,
  );
  text(
    "progress",
    working && latest
      ? [view.file, latest.step.replaceAll("_", " "), latest.detail]
          .filter(Boolean)
          .join(" · ")
      : detail!,
  );
}
function draw(view: ShiftView) {
  showJob(view);
  desk = view;
  get("state").dataset.state = view.mode;
  text("state", states[view.mode]);
  text("repo", view.repo || "Local workspace");
  text("draft-count", view.drafts.length);
  text("approval-count", view.review.length);
  text("cycles", view.cycles);
  text("reverted", view.reverted);
  text("next", view.next ? time(view.next) : "—");
  const source = view.gateSource === "SONAR_PR" ? "PR · " : "Main · ";
  text("gate", view.gate ? source + view.gate : "—");
  text("stamp", "Checked at " + time(Date.now()));
  render();
}
async function refresh() {
  const button = get<HTMLButtonElement>("refresh");
  if (button.disabled) return;
  button.disabled = true;
  try {
    const r = await fetch("/api/shift", { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw Error("No data");
    draw((await r.json()) as ShiftView);
  } catch {
    desk = undefined;
    showJob();
    get("state").dataset.state = "offline";
    text("state", "Offline");
    for (const id of [
      "draft-count",
      "approval-count",
      "cycles",
      "reverted",
      "next",
      "gate",
    ])
      text(id, "—");
    text("stamp", "Connection lost");
    render();
  } finally {
    button.disabled = false;
  }
}
for (const button of filters)
  button.addEventListener("click", () => {
    filter = button.dataset.filter as Filter;
    for (const item of filters)
      item.setAttribute("aria-pressed", String(item === button));
    render();
    rows.scrollTop = 0;
  });
get("refresh").addEventListener("click", refresh);
get("handover").addEventListener("click", async () => {
  get<HTMLDialogElement>("summary").showModal();
  text("report-text", "Checking for this shift’s report…");
  get("download").hidden = true;
  try {
    const res = await fetch("/morning-report.md", {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw Error("Missing report");
    text("report-text", await res.text());
    get("download").hidden = false;
  } catch {
    text(
      "report-text",
      desk?.activity.length
        ? "The report is not available yet. Run npm run report in the ShiftGuard checkout to generate it."
        : "No shift recorded yet. A handover will appear here when your first report is generated.",
    );
  }
});
async function openDesk() {
  await refresh();
  if (location.hash === "#report") get("handover").click();
}
void openDesk();
window.setInterval(() => {
  if (!document.hidden) void refresh();
}, 10000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});
