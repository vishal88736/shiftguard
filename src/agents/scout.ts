import { createHash } from "node:crypto";
import type { Settings, Checkpoint, Task } from "../types.js";
import { git, run, validate } from "../tools/git.js";
import { baseline, issues } from "../tools/sonar.js";
import { log, redact } from "../state/journal.js";
import { risk } from "./policy-gate.js";
export async function checks(dir: string, c: Checkpoint) {
  const failures: string[] = [];
  for (const name of ["lint", "typecheck", "test"]) {
    const r = await run("npm", ["run", name], dir);
    log(c, "CHECK", name + " exit " + r.code);
    if (r.code) failures.push(name + " " + redact(r.out + " " + r.err));
  }
  return failures;
}
const MANUAL_REVIEW_RULES = new Set([
  "typescript:S1135",
  "typescript:S1874",
  "typescript:S7724",
]);
const RULE_PRIORITY: Record<string, number> = {
  "typescript:S7781": 1,
  "typescript:S6606": 2,
  "typescript:S6557": 3,
  "typescript:S6594": 4,
};
export function issueReason(i: {
  type: string;
  severity: string;
  rule: string;
}) {
  if (
    i.type !== "CODE_SMELL" ||
    !["MINOR", "INFO", "MAJOR"].includes(i.severity)
  )
    return "sensitive or high severity finding";
  if (MANUAL_REVIEW_RULES.has(i.rule))
    return "requires human review (" + i.rule + ")";
  return "";
}
export function issuePriority(i: { severity: string; rule: string }) {
  return (
    RULE_PRIORITY[i.rule] ??
    10 + ["INFO", "MINOR", "MAJOR"].indexOf(i.severity) + 1
  );
}
export async function scout(s: Settings, c: Checkpoint) {
  await validate(s);
  c.base = await git(s.repo, "rev-parse", "HEAD");
  c.baseline = await checks(s.repo, c);
  log(c, "SONAR_MAIN", await baseline(s));
  const found: Task[] = [];
  function add(
    key: string,
    file: string,
    evidence: string,
    reason?: string,
    line?: number,
    rule?: string,
    priority = 0,
  ) {
    const id = createHash("sha256")
      .update(s.slug + ":" + key)
      .digest("hex")
      .slice(0, 16);
    const blocked = reason || risk(file, s.policy);
    found.push({
      id,
      file,
      evidence: redact(evidence),
      line,
      rule,
      priority,
      reason: blocked,
      status: "PENDING",
      done: [],
    });
  }
  for (const failure of c.baseline)
    add(
      failure,
      failure.match(/(?:src|lib)\/[\w/.-]+\.[jt]sx?/)?.[0] ?? "unknown",
      failure,
    );
  const open = await issues(s);
  log(c, "SONAR_DISCOVERY", s.key + " • " + open.length + " open");
  for (const i of open) {
    add(
      i.key,
      i.component.slice(s.key.length + 1),
      [i.rule, i.line, i.message, ...c.baseline].join(" "),
      issueReason(i),
      i.line,
      i.rule,
      issuePriority(i),
    );
  }
  return found.sort(
    (a, b) =>
      Number(Boolean(a.reason)) - Number(Boolean(b.reason)) ||
      (a.priority ?? 0) - (b.priority ?? 0) ||
      a.id.localeCompare(b.id),
  );
}
