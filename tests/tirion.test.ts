import { it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { parse, taskContext } from "../src/tools/tirion.js";
import { withGemma } from "../src/tools/gemma.js";
import { tree } from "../src/tools/git.js";

it("includes line bounds and target line in Tirion task context", () => {
  const cwd = process.cwd();
  const dir = mkdtempSync(tmpdir() + "/sg-ctx-");
  process.chdir(dir);
  try {
    const task = {
      id: "ctx1",
      file: "src/a.ts",
      line: 2,
      rule: "typescript:S6594",
      evidence: "typescript:S6594 2 Use RegExp.exec()",
      status: "IN_PROGRESS" as const,
      done: [],
    };
    const root = tree(task);
    mkdirSync(root + "/src", { recursive: true });
    writeFileSync(root + "/src/a.ts", "const a = 1;\nconst b = 2;\nconst c = 3;\n");
    const parsed = JSON.parse(taskContext(task));
    expect(parsed.start_line).toBe(1);
    expect(parsed.end_line).toBe(4);
    expect(parsed.target_line).toBe("const b = 2;");
    expect(parsed.hint).toContain(".exec(");
    expect(parsed.expected_sha256).toMatch(/^[0-9a-f]{64}$/);
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

const response = {
  exit_code: 0,
  exit_classification: "success",
  outcome: { status: "completed" },
  permissions: { mode: "fail-on-ask", denied: 0 },
  tools: { denials: 0, successes: 2 },
  usage: {
    session: { input_tokens: 12, output_tokens: 7, estimated_usd_micros: 5000 },
  },
};
it("parses Tirion session usage without treating its permission mode as a refusal", () => {
  const decode = (record: unknown) => parse(0, JSON.stringify(record), "");
  expect(decode(response)).toEqual({ kind: "ok", tokens: 19, cost: 0.005 });
  expect(
    decode({ ...response, usage: { session: { input_tokens: 5 } } }).tokens,
  ).toBeUndefined();
  expect(
    decode({
      ...response,
      usage: { ...response.usage, session_incomplete: true },
    }).cost,
  ).toBeUndefined();
  expect(decode({ ...response, tools: { denials: 1 } }).kind).toBe("denied");
  expect(decode({ ...response, permissions: { denied: 1 } }).kind).toBe(
    "denied",
  );
  expect(decode({ ...response, exit_code: 1 }).kind).toBe("failed");
  expect(decode({ ...response, outcome: { status: "incomplete" } }).kind).toBe(
    "failed",
  );
  expect(
    decode({ ...response, exit_classification: "connection_lost" }).kind,
  ).toBe("failed");
  expect(parse(75, JSON.stringify(response), "").kind).toBe("failed");
  expect(parse(0, "not JSON", "").kind).toBe("failed");
  expect(parse(1, "", "Permission denied").kind).toBe("denied");
});

it("restricts local Gemma to the configured model and streams the original result", async () => {
  const real = globalThis.fetch;
  const reply = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.body) {
      const body = JSON.parse(String(init.body));
      expect(body.think).toBe(
        body.model.startsWith("gemma") ? false : undefined,
      );
      expect(body.options.temperature).toBe(0);
    }
    return new Response('{"done":true}');
  });
  vi.stubEnv("TIRION_OFFLINE", "1");
  vi.stubEnv("TIRION_BUILD_PROVIDER_PROFILE", "ollama");
  vi.stubEnv("TIRION_BUILD_BASE_MODEL", "gemma4:e4b");
  vi.stubGlobal("fetch", reply);
  try {
    await withGemma(async (env) => {
      const base = env.OLLAMA_BASE_URL!;
      expect((await real(base + "/pull", { method: "POST" })).status).toBe(403);
      expect((await real(base + "/ps")).status).toBe(200);
      const post = (model: string) =>
        real(base + "/chat", {
          method: "POST",
          body: JSON.stringify({ model }),
        });
      expect((await post("other")).status).toBe(502);
      expect(await (await post("gemma4:e4b")).text()).toBe('{"done":true}');
    });
    vi.stubEnv("TIRION_BUILD_BASE_MODEL", "qwen3.5:4b");
    await withGemma(async (env) => {
      const res = await real(env.OLLAMA_BASE_URL! + "/chat", {
        method: "POST",
        body: JSON.stringify({ model: "qwen3.5:4b" }),
      });
      expect(await res.text()).toBe('{"done":true}');
    });
    expect(reply).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
