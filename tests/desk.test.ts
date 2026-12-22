import { it, expect } from "vitest";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { buildDesk, deskServer } from "../src/desk.js";
import { fresh, lock, save } from "../src/state/checkpoint.js";
import { log, queue } from "../src/state/journal.js";
it("serves only the local allowlist, handles a partial journal and isolates shifts", async () => {
  const cwd = process.cwd();
  const dir = mkdtempSync(tmpdir() + "/shiftguard-desk-");
  const srv = deskServer().listen(0, "127.0.0.1");
  await once(srv, "listening");
  const address = srv.address();
  if (!address || typeof address === "string") throw Error("No local address");
  const url = "http://127.0.0.1:" + address.port;
  try {
    const html = await fetch(url + "/");
    expect(await html.text()).toContain("ShiftGuard");
    expect(html.headers.get("content-security-policy")).toContain(
      "default-src 'self'",
    );
    expect((await fetch(url + "/.env")).status).toBe(404);
    expect((await fetch(url + "/api/shift", { method: "POST" })).status).toBe(
      403,
    );
    process.chdir(dir);
    expect(buildDesk().mode).toBe("idle");
    const previous = fresh();
    log(previous, "START", "old/repo");
    const c = fresh();
    c.next = Date.now() + 60000;
    const release = lock();
    save(c);
    log(c, "START", "owner/repo");
    log(c, "CYCLE");
    c.active = "draft";
    log(c, "VERIFIED", "https://github.com/owner/repo/pull/7");
    log(c, "VERIFIED", "https://github.com/owner/repo/pull/7");
    log(c, "SONAR_PR", "OK");
    c.active = "blocked";
    queue(
      c,
      {
        id: "blocked",
        file: "auth.ts",
        status: "PENDING",
        done: [],
        evidence: "",
      },
      "protected",
    );
    const response = await fetch(url + "/api/shift");
    expect(await response.json()).toMatchObject({
      mode: "running",
      next: c.next,
      repo: "owner/repo",
      cycles: 1,
      gate: "OK",
      gateSource: "SONAR_PR",
      review: [{ file: "auth.ts" }],
      drafts: [{ task: "draft" }],
    });
    release();
    expect(buildDesk().mode).toBe("interrupted");
    log(c, "FINISHED");
    appendFileSync("runs/night-shift.jsonl", '{"partial"');
    expect(buildDesk().mode).toBe("finished");
    writeFileSync("runs/morning-report.md", previous.shift);
    expect((await fetch(url + "/morning-report.md")).status).toBe(404);
    writeFileSync("runs/morning-report.md", c.shift);
    expect(await (await fetch(url + "/morning-report.md")).text()).toBe(
      c.shift,
    );
    writeFileSync("runs/night-shift.jsonl", "invalid\n");
    expect((await fetch(url + "/api/shift")).status).toBe(503);
  } finally {
    srv.close();
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
