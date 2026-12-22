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
    const safe =
      i.type === "CODE_SMELL" &&
      ["MINOR", "INFO", "MAJOR"].includes(i.severity);
    add(
      i.key,
      i.component.slice(s.key.length + 1),
      [i.rule, i.line, i.message, ...c.baseline].join(" "),
      safe ? "" : "sensitive or high severity finding",
      i.line,
      i.rule,
      ["INFO", "MINOR", "MAJOR"].indexOf(i.severity) + 1,
    );
  }
  return found.sort(
    (a, b) =>
      Number(Boolean(a.reason)) - Number(Boolean(b.reason)) ||
      (a.priority ?? 0) - (b.priority ?? 0) ||
      a.id.localeCompare(b.id),
  );
}
