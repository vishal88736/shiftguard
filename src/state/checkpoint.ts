import {
  openSync,
  writeFileSync,
  closeSync,
  fsyncSync,
  renameSync,
  mkdirSync,
  readFileSync,
  existsSync,
  unlinkSync,
  linkSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Checkpoint } from "../types.js";
export const statePath = ".shiftguard/checkpoint.json";
export function atomic(path: string, data: unknown) {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID();
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(data, null, 2));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  const parent = openSync(dir, "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}
export function read<T>(path: string, fallback: T): T {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
}
export function save(c: Checkpoint) {
  atomic(statePath, c);
}
export function fresh(now = Date.now()): Checkpoint {
  return {
    shift: randomUUID(),
    start: now,
    next: now,
    cycle: 1,
    recoveryCount: 0,
    step: "discover",
    tasks: [],
    base: "",
    baseline: [],
  };
}
export function lock(path = ".shiftguard/shift.lock") {
  const tmp = path + "." + randomUUID();
  atomic(tmp, process.pid);
  try {
    if (existsSync(path)) {
      const pid = read<number>(path, 0);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw Error("Malformed lock");
      try {
        process.kill(pid, 0);
        throw Error("Shift already running");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        if (read(path, 0) === pid) unlinkSync(path);
      }
    }
    linkSync(tmp, path);
  } finally {
    unlinkSync(tmp);
  }
  return () => {
    if (read(path, 0) === process.pid) unlinkSync(path);
  };
}
