import { setTimeout as sleep } from "node:timers/promises";
import {
  fresh,
  read,
  save,
  lock,
  atomic,
  statePath,
} from "../state/checkpoint.js";
import { log, approvals } from "../state/journal.js";
import { crew, live, type Ports } from "./crew.js";
import type { Settings, Checkpoint } from "../types.js";
import { report } from "../report.js";
export function restore(s: Settings, single = false) {
  const c = read<Checkpoint | undefined>(statePath, undefined);
  const target = JSON.stringify([
    s.slug,
    s.repo,
    s.key,
    s.policy,
    single,
    s.interval,
    s.duration,
    s.limit,
  ]);
  if (!c || c.finished) {
    const next = fresh();
    next.target = target;
    atomic(".shiftguard/active-policy.json", s.policy);
    atomic(approvals, read(approvals, []));
    save(next);
    log(next, "START", s.slug);
    return next;
  }
  if (c.target !== target)
    throw Error(
      "Target, policy or schedule changed. Resume with the original command and settings.",
    );
  c.recoveryCount++;
  save(c);
  log(c, "RECOVERY", "resume " + c.step);
  return c;
}
export async function cycle(c: Checkpoint, s: Settings, p: Ports = live) {
  log(c, "CYCLE", String(c.cycle));
  for (let i = c.processed ?? 0; i < s.limit; i++) {
    const task = await crew(c, s, p);
    c.processed = i + 1;
    c.active = undefined;
    c.omega = undefined;
    c.step = "discover";
    save(c);
    if (!task) break;
  }
}
export async function schedule(s: Settings, single = false) {
  const release = lock();
  try {
    const c = restore(s, single);
    const end = c.start + s.duration * 60000;
    while ((single ? c.cycle === 1 : Date.now() < end) || c.active || c.omega) {
      await sleep(Math.max(0, Math.min(c.next, end) - Date.now()));
      if (!single && Date.now() >= end && !c.active && !c.omega) break;
      try {
        await cycle(c, s);
      } catch (e) {
        log(c, "CYCLE_ERROR", String(e));
        if (c.active) {
          await sleep(60000);
          continue;
        }
      }
      c.processed = 0;
      c.discovered = false;
      c.omega = undefined;
      c.cycle++;
      c.next = Math.max(Date.now(), c.next + s.interval * 60000);
      save(c);
    }
    c.finished = true;
    save(c);
    log(c, "FINISHED");
    await report(process.env.REPORT_NOTIFY_ON_FINISH === "true");
  } finally {
    release();
  }
}
