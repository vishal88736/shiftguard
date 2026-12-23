import { setDefaultResultOrder } from "node:dns";
import { startDesk } from "./desk.js";
import { config } from "./config.js";
import { schedule } from "./omega/scheduler.js";
import { report, sendMorningReport } from "./report.js";
import { run, validate } from "./tools/git.js";
import { baseline, issues } from "./tools/sonar.js";
import { redact } from "./state/journal.js";
import type { Settings } from "./types.js";
async function doctor(s: Settings) {
  let ready = true;
  async function check(label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      console.log("OK", label);
    } catch (e) {
      ready = false;
      console.error("WARN", label, redact(String(e)));
    }
  }
  for (const [bin, args] of [
    ["gh", ["api", "user"]],
    ["tirion", ["--version"]],
    ["tirion", ["--help"]],
    ["tirion", ["doctor", "--json"]],
  ] as const) {
    await check(bin + " " + args.join(" "), async () => {
      const r = await run(bin, [...args], process.cwd(), 20000);
      if (r.code) throw Error("Check installation and login");
      if (args[0] === "--help")
        for (const flag of [
          "--prompt",
          "--cd",
          "--timeout",
          "--format",
          "--prompt-permission-mode",
        ])
          if (!r.out.includes(flag)) throw Error("Missing " + flag);
      if (args[0] === "doctor" && JSON.parse(r.out)?.data?.ok !== true)
        throw Error("Tirion reported an unhealthy installation");
    });
  }
  await check("target", () => validate(s));
  if (process.env.TIRION_BUILD_PROVIDER_PROFILE === "ollama") {
    await check("local Ollama model", async () => {
      const res = await fetch("http://127.0.0.1:11434/api/show", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ model: process.env.TIRION_BUILD_BASE_MODEL }),
      });
      if (!res.ok) throw Error("Configured Ollama model unavailable");
      await res.arrayBuffer();
    });
  }
  await check("SonarQube", async () => {
    if (!s.token || !s.key)
      throw Error("Set SONAR_TOKEN and TARGET_SONAR_PROJECT_KEY");
    console.log("Gate", await baseline(s));
    console.log("Open issues", (await issues(s)).length);
  });
  return ready;
}
async function main() {
  if (process.argv[2] === "ui") return startDesk();
  const s = config();
  if (process.env.SHIFT_DNS_ORDER === "ipv4first")
    setDefaultResultOrder("ipv4first");
  switch (process.argv[2]) {
    case "brief:check":
      console.log(s.policy);
      return;
    case "doctor":
      if (!(await doctor(s))) process.exitCode = 1;
      return;
    case "report":
      return report(
        process.argv.includes("--notify") ||
          process.env.REPORT_NOTIFY_ON_FINISH === "true",
      );
    case "report:send":
      return sendMorningReport();
    case "shift:once":
    case "shift:start":
      if (!(await doctor(s))) throw Error("Preflight incomplete");
      return schedule(s, process.argv[2] === "shift:once");
    default:
      throw Error("Unknown command");
  }
}
main().catch((e) => {
  console.error(redact(String(e)));
  process.exitCode = 1;
});
