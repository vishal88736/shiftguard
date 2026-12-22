import { AgentWorkflowRunner, OmegaRuntime } from "@future-agi/omega-core";
import { FileMemoryStore } from "@future-agi/omega-memory";
import type { Checkpoint, Settings, Task, Step } from "../types.js";
import { log, queue, redact } from "../state/journal.js";
import { save } from "../state/checkpoint.js";
import { risk, guard } from "../agents/policy-gate.js";
import { scout } from "../agents/scout.js";
import { fix } from "../agents/tirion-fixer.js";
import { local, verify } from "../agents/verifier-reporter.js";
import { prepare, inspect, tree, cleanup } from "../tools/git.js";
import { tirion } from "../tools/tirion.js";
export const live = { scout, prepare, tirion, inspect, local, verify, cleanup };
export type Ports = typeof live;
const actions: Step[] = [
  "classify",
  "create_worktree",
  "invoke_tirion",
  "inspect_diff",
  "verify_local",
  "verify_sonar",
  "finalize",
];
function advance(c: Checkpoint, t: Task, step: Step) {
  t.done.push(step);
  c.step = t.reason
    ? "finalize"
    : (actions[actions.indexOf(step) + 1] ?? "finalize");
  save(c);
  log(c, "COMPLETED", step);
}
async function finish(c: Checkpoint, t: Task, s: Settings, p: Ports) {
  if (!t.reason && t.gate !== "OK") throw Error("Missing gate");
  try {
    if (!t.reason?.startsWith("Interrupted worker"))
      await p.cleanup(s, t, Boolean(t.reason));
    if (t.status !== "PENDING_APPROVAL")
      t.status = t.reason ? "REVERTED" : "VERIFIED";
  } catch {
    queue(c, t, "Cleanup incomplete. Inspect " + (t.branch ?? t.id));
  }
  log(
    c,
    t.status,
    [t.file, t.rule, t.reason, t.sha, t.url, t.gate].filter(Boolean).join(" "),
  );
}
async function execute(
  c: Checkpoint,
  s: Settings,
  p: Ports,
  t: Task,
  step: Step,
) {
  switch (step) {
    case "classify": {
      const blocked = t.reason || risk(t.file, s.policy);
      if (blocked) queue(c, t, blocked);
      else {
        t.status = "IN_PROGRESS";
        log(c, "ALLOW", [t.file, t.evidence].join(" "));
      }
      break;
    }
    case "create_worktree":
      await p.prepare(s, c, t);
      log(c, "WORKTREE", t.branch);
      break;
    case "invoke_tirion":
      await fix(c, t, () => p.tirion(t));
      break;
    case "inspect_diff": {
      const changes = await p.inspect(tree(t), c.base);
      const reason =
        guard(changes, s.policy) ||
        (changes.some((d) => d.file !== t.file) ? "Unrequested edit" : "");
      if (reason) queue(c, t, reason);
      break;
    }
    case "verify_local":
      await p.local(c, t);
      log(c, "LOCAL_VERIFIED", t.file);
      break;
    case "verify_sonar":
      await p.verify(s, c, t);
      break;
    case "finalize":
      await finish(c, t, s, p);
      break;
  }
}
async function discover(
  c: Checkpoint,
  s: Settings,
  p: Ports,
  m: FileMemoryStore,
) {
  if (!c.discovered) {
    c.tasks = c.tasks.filter((t) => t.status !== "PENDING");
    const seen = new Set((await m.list("global")).map((r) => r.content));
    for (const task of await p.scout(s, c))
      if (!seen.has(task.id) && !c.tasks.some((t) => t.id === task.id))
        c.tasks.push(task);
    c.discovered = true;
    log(
      c,
      "DISCOVERED",
      String(c.tasks.filter((t) => t.status === "PENDING").length) +
        " new tasks",
    );
  }
  if (!c.active) {
    c.active =
      c.tasks.find((t) => t.status === "PENDING" && !t.reason)?.id ??
      c.tasks.find((t) => t.status === "PENDING")?.id;
    c.step = c.active ? "classify" : "finalize";
  }
  save(c);
}
function queueBlocked(c: Checkpoint) {
  const selected = c.active;
  for (const task of c.tasks) {
    if (task.id !== selected && task.status === "PENDING" && task.reason) {
      c.active = task.id;
      queue(c, task, task.reason);
    }
  }
  c.active = selected;
  save(c);
}
export async function crew(c: Checkpoint, s: Settings, p: Ports = live) {
  const memory = new FileMemoryStore(".shiftguard/memory.json");
  const roles: Record<string, Step[]> = {
    scout: ["discover"],
    policy: ["classify"],
    fixer: ["create_worktree", "invoke_tirion"],
    verifier: ["inspect_diff", "verify_local", "verify_sonar", "finalize"],
  };
  const runtime = new OmegaRuntime();
  const agents = Object.keys(roles).map((id) => ({
    id,
    name: id,
    model: id,
    instructions: "Execute approved " + id + " operations only.",
  }));
  async function handoff(id: string) {
    log(c, "HANDOFF", id);
    if (id === "scout") await discover(c, s, p, memory);
    if (id === "policy") queueBlocked(c);
    const t = c.tasks.find((item) => item.id === c.active);
    if (!t) return { content: "No tasks" };
    for (const step of roles[id] ?? []) {
      if (step === "discover" || t.done.includes(step) || step !== c.step)
        continue;
      log(c, "BEGIN", step);
      try {
        await execute(c, s, p, t, step);
      } catch (e) {
        if (step === "finalize") throw e;
        t.reason = redact(String(e));
        log(c, "FAILURE", t.reason);
      }
      advance(c, t, step);
    }
    return {
      content: JSON.stringify({ task: t.id, status: t.status, next: c.step }),
    };
  }
  for (const a of agents)
    runtime.providers.register({
      id: a.id,
      supports: ["text"],
      generate: () => handoff(a.id),
    });
  const graph = {
    id: "shiftguard",
    name: "ShiftGuard",
    nodes: agents.map((a) => ({
      id: a.id,
      kind: "agent" as const,
      config: { agentId: a.id },
    })),
    edges: agents
      .slice(1)
      .map((a, i) => ({ id: "edge" + i, source: agents[i]!.id, target: a.id })),
  };
  const runner = new AgentWorkflowRunner({
    runtime,
    agents,
    durability: "sync",
    onCheckpoint: (cp) => {
      if (cp.phase !== "failed") {
        c.omega = cp;
        save(c);
      }
    },
  });
  const input = { input: c.shift + "-" + c.cycle };
  if (c.omega?.phase !== "finished") {
    const result = c.omega
      ? await runner.resume(graph, input, { checkpoint: c.omega })
      : await runner.run(graph, input);
    if (result.status !== "succeeded")
      throw Error(
        "Omega workflow " +
          result.status +
          " " +
          (result.statusReason ?? JSON.stringify(result.steps.at(-1)?.error)),
      );
  }
  const t = c.tasks.find((task) => task.id === c.active);
  if (
    t?.status === "VERIFIED" &&
    !(await memory.list("global")).some((r) => r.content === t.id)
  )
    await memory.put({
      scope: "global",
      content: t.id,
      tags: [s.slug],
      importance: 1,
    });
  if (!t || t.status === "PENDING_APPROVAL") log(c, "NO_ACTIONABLE_TASKS");
  return t;
}
