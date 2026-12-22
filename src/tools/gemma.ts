import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";

type Options = {
  model?: string;
  think?: boolean;
  options?: Record<string, unknown>;
};
const endpoints = new Map([
  ["/api/show", "POST"],
  ["/api/ps", "GET"],
  ["/api/version", "GET"],
  ["/api/tags", "GET"],
  ["/api/chat", "POST"],
]);
const ollama = "http://127.0.0.1:11434";
async function payload(req: IncomingMessage) {
  if (req.method === "GET") return;
  let raw = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw Error("Request too large");
  }
  const body = JSON.parse(raw) as Options;
  if (body.model !== process.env.TIRION_BUILD_BASE_MODEL)
    throw Error("Unexpected model");
  if (req.url === "/api/chat") {
    if (body.model?.startsWith("gemma")) body.think = false;
    body.options = { ...body.options, temperature: 0 };
  }
  return JSON.stringify(body);
}
async function forward(req: IncomingMessage, res: ServerResponse) {
  const path = req.url ?? "";
  if (!req.method || endpoints.get(path) !== req.method || req.headers.origin) {
    res.writeHead(403).end();
    return;
  }
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const response = await fetch(ollama + path, {
    method: req.method,
    redirect: "error",
    signal: controller.signal,
    headers: { "Content-Type": "application/json" },
    body: await payload(req),
  });
  res.writeHead(response.status, {
    "Content-Type": response.headers.get("content-type") ?? "application/json",
  });
  if (!response.body) return res.end();
  const reader = response.body.getReader();
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (!res.write(part.value))
      await once(res, "drain", { signal: controller.signal });
  }
  res.end();
}
// Keep local offline Ollama models deterministic at temperature 0.
// The installed Tirion Ollama provider also omits think for gemma --reasoning-effort off.
export async function withGemma<T>(
  invoke: (env: NodeJS.ProcessEnv) => Promise<T>,
) {
  if (
    process.env.TIRION_OFFLINE !== "1" ||
    process.env.TIRION_BUILD_PROVIDER_PROFILE !== "ollama" ||
    !process.env.TIRION_BUILD_BASE_MODEL
  )
    return invoke({});
  const server = createServer((req, res) => {
    forward(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string")
      throw Error("No local Ollama endpoint");
    return await invoke({
      OLLAMA_BASE_URL: "http://127.0.0.1:" + addr.port + "/api",
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
