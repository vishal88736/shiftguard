import { existsSync } from "node:fs";
import { atomic, read, save } from "../state/checkpoint.js";
import { log, queue } from "../state/journal.js";
import type { Task, Checkpoint } from "../types.js";
import type { Result } from "../tools/tirion.js";
export async function fix(
  c: Checkpoint,
  t: Task,
  worker: () => Promise<Result>,
) {
  for (let i = t.attempts ?? 0; i < 2; i++) {
    const receipt =
      ".shiftguard/receipts/" + c.shift + "-" + t.id + "-" + i + ".json";
    if (t.intent === "worker" && !existsSync(receipt)) {
      queue(
        c,
        t,
        "Interrupted worker without receipt. Inspect worktree before retrying.",
      );
      return;
    }
    let r = read<Result | undefined>(receipt, undefined);
    if (!r) {
      t.intent = "worker";
      save(c);
      log(
        c,
        "TIRION_CALL",
        [t.file, t.rule, "attempt", i + 1].filter(Boolean).join(" "),
      );
      r = await worker();
      atomic(receipt, r);
    }
    t.intent = undefined;
    t.attempts = i + 1;
    log(c, "TIRION_RESULT", r.kind, { tokens: r.tokens, cost: r.cost });
    if (r.kind === "retry" && i === 0) {
      save(c);
      continue;
    }
    if (r.kind === "denied") {
      queue(c, t, "Tirion permission denied");
      return;
    }
    if (r.kind !== "ok") throw Error("Tirion failed");
    t.status = "FIXED";
    return;
  }
}
