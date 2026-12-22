import { setTimeout as wait } from "node:timers/promises";
import type { Settings, Checkpoint, Task } from "../types.js";
import { git, tree, draft, command } from "../tools/git.js";
import { gate } from "../tools/sonar.js";
import { save } from "../state/checkpoint.js";
import { log } from "../state/journal.js";
import { checks } from "./scout.js";
export async function local(c: Checkpoint, t: Task) {
  const dir = tree(t);
  if ((await git(dir, "rev-parse", "HEAD")) !== c.base)
    throw Error("Unexpected commit");
  const before = await git(dir, "write-tree");
  if ((await checks(dir, c)).length) throw Error("Local checks failed");
  if (
    (await git(dir, "status", "--porcelain").then((x) => !x)) ||
    (await git(dir, "diff", "--name-only")) ||
    (await git(dir, "write-tree")) !== before
  )
    throw Error("Candidate changed during checks");
}
export async function verify(s: Settings, c: Checkpoint, t: Task) {
  await draft(s, c, t);
  t.since ??= Date.now();
  save(c);
  log(c, "DRAFT", t.url);
  while (Date.now() - t.since < 300000) {
    let status: string;
    try {
      status = await gate(s, t.pr);
    } catch {
      status = "unavailable";
    }
    log(c, "SONAR_PR", status);
    if (status === "OK") {
      const head = await command("gh", [
        "pr",
        "view",
        String(t.pr),
        "--repo",
        s.slug,
        "--json",
        "headRefOid,isDraft,state",
        "--jq",
        'select(.state=="OPEN" and .isDraft) | .headRefOid',
      ]);
      if (head !== t.sha) throw Error("PR head or state changed");
      t.gate = status;
      return;
    }
    if (status === "ERROR") throw Error("PR quality gate failed");
    await wait(10000);
  }
  throw Error("PR quality gate timeout");
}
