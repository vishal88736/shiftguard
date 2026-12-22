import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  mkdtempSync,
  rmSync,
  appendFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import {
  lock,
  read,
  statePath,
  atomic,
  save,
} from "../src/state/checkpoint.js";
import { cycle, restore } from "../src/omega/scheduler.js";
import type { Checkpoint, Settings } from "../src/types.js";
const settings: Settings = {
  repo: "fixture",
  slug: "test/fixture",
  token: "",
  key: "",
  limit: 1,
  duration: 1,
  interval: 1,
  policy: { files: 3, lines: 100, protected: [], autoMerge: false },
};
async function child(dir: string) {
  process.chdir(dir);
  const release = lock();
  try {
    const c = restore(settings);
    await cycle(c, settings, {
      scout: async () => [
        {
          id: "fixture",
          file: "src/a.ts",
          status: "PENDING",
          done: [],
          evidence: "test",
        },
      ],
      prepare: async () => {},
      tirion: async () => {
        appendFileSync("calls", "worker\n", { flush: true });
        return { kind: "ok" };
      },
      inspect: async () => {
        if (!c.recoveryCount) {
          atomic("inside-step", true);
          await wait(30000);
        }
        return [{ file: "src/a.ts", added: ["fix"], removed: ["old"] }];
      },
      local: async () => {},
      verify: async (_s, _c, t) => {
        t.gate = "OK";
      },
      cleanup: async () => {},
    });
    c.finished = true;
    save(c);
  } finally {
    release();
  }
}
async function proof() {
  const dir = mkdtempSync(tmpdir() + "/shiftguard-");
  function launch() {
    return spawn(
      process.execPath,
      ["--import", "tsx", fileURLToPath(import.meta.url), dir],
      { stdio: ["ignore", "inherit", "inherit"], timeout: 25000 },
    );
  }
  const state = () =>
    read<Checkpoint | undefined>(dir + "/" + statePath, undefined);
  console.log("Recovery test • real Omega, fixture worker and checks");
  const first = launch();
  try {
    const stopped = once(first, "exit");
    const until = Date.now() + 15000;
    while (
      !existsSync(dir + "/inside-step") &&
      Date.now() < until &&
      first.exitCode === null
    )
      await wait(25);
    assert.ok(existsSync(dir + "/inside-step"));
    assert.equal(state()?.step, "inspect_diff");
    assert.ok(state()?.tasks[0]?.done.includes("invoke_tirion"));
    first.kill("SIGKILL");
    assert.equal((await stopped)[1], "SIGKILL");
    console.log("SIGKILL confirmed. Restarting same command.");
    assert.equal((await once(launch(), "exit"))[0], 0);
    const c = state();
    assert.ok(c?.finished && c.recoveryCount >= 1);
    assert.equal(c.tasks[0]?.status, "VERIFIED");
    assert.equal(readFileSync(dir + "/calls", "utf8"), "worker\n");
    for (const ext of ["log", "jsonl"])
      assert.match(
        readFileSync(dir + "/runs/night-shift." + ext, "utf8"),
        /RECOVERY.*inspect_diff/,
      );
    console.log(
      "PASS • recovered at inspect_diff • 1 worker invocation • 0 duplicates",
    );
  } finally {
    if (first.exitCode === null && !first.signalCode) first.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[2]) await child(process.argv[2]);
else await proof();
