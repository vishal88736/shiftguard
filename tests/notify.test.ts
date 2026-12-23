import { describe, it, expect, vi } from "vitest";
import {
  buildDigest,
  discordPayload,
  slackPayload,
  sendDigest,
  validWebhookUrl,
} from "../src/tools/notify.js";
import type { ApprovalItem, JournalEvent } from "../src/types.js";

const sampleEvents: JournalEvent[] = [
  {
    at: "2026-12-22T20:07:29.072Z",
    shift: "shift-1",
    cycle: 1,
    event: "START",
    step: "discover",
    detail: "owner/repo",
  },
  {
    at: "2026-12-22T20:07:29.100Z",
    shift: "shift-1",
    cycle: 1,
    event: "CYCLE",
    step: "discover",
    detail: "1",
  },
  {
    at: "2026-12-22T20:07:30.000Z",
    shift: "shift-1",
    cycle: 1,
    event: "CHECK",
    step: "discover",
    detail: "lint exit 0",
  },
  {
    at: "2026-12-22T20:07:31.000Z",
    shift: "shift-1",
    cycle: 1,
    event: "SONAR_MAIN",
    step: "discover",
    detail: "OK",
  },
  {
    at: "2026-12-22T20:09:20.000Z",
    shift: "shift-1",
    cycle: 1,
    task: "t1",
    event: "VERIFIED",
    step: "finalize",
    detail:
      "src/encoding.ts typescript:S7781 OK https://github.com/owner/repo/pull/2",
  },
  {
    at: "2026-12-22T21:13:05.000Z",
    shift: "shift-1",
    cycle: 2,
    task: "t2",
    event: "REVERTED",
    step: "finalize",
    detail:
      "src/parse.ts typescript:S7781 timeout https://github.com/owner/repo/pull/5",
  },
  {
    at: "2026-12-23T02:27:29.072Z",
    shift: "shift-1",
    cycle: 3,
    event: "FINISHED",
    step: "discover",
    detail: "",
  },
];

const sampleApprovals: ApprovalItem[] = [
  {
    at: "2026-12-22T20:07:35.000Z",
    shift: "shift-1",
    id: "a1",
    status: "PENDING_APPROVAL",
    file: "src/utils.ts",
    reason: "sensitive or high severity finding",
  },
];

describe("notify webhook validation", () => {
  it("accepts valid Discord and Slack webhook URLs", () => {
    const discord = "https://discord.com/api/webhooks/123456789/abc_DEF-123";
    const slack =
      "https://hooks.slack.com/services/T00001/B00002/XyZ123abc456";
    expect(validWebhookUrl("discord", discord)).toBe(discord);
    expect(validWebhookUrl("slack", slack)).toBe(slack);
    expect(validWebhookUrl("discord", "")).toBe("");
  });

  it("rejects non-HTTPS, SSRF, query strings, and wrong hosts", () => {
    expect(() =>
      validWebhookUrl("discord", "http://discord.com/api/webhooks/1/abc"),
    ).toThrow("Invalid discord webhook URL");
    expect(() =>
      validWebhookUrl("discord", "https://127.0.0.1/api/webhooks/1/abc"),
    ).toThrow("Invalid discord webhook URL");
    expect(() =>
      validWebhookUrl(
        "discord",
        "https://discord.com/api/webhooks/1/abc?wait=true",
      ),
    ).toThrow("Invalid discord webhook URL");
    expect(() =>
      validWebhookUrl("slack", "https://evil.example/services/T1/B2/abc"),
    ).toThrow("Invalid slack webhook URL");
  });
});

describe("morning report digest & delivery", () => {
  it("builds honest digest and valid Discord/Slack payloads", () => {
    const digest = buildDigest(
      sampleEvents,
      sampleApprovals,
      "Review pending drafts first",
    );
    expect(digest.summary).toBe(
      "1 verified drafts · 1 reverted · 1 awaiting review",
    );
    expect(digest.statusLine).toContain("380.0 min");
    expect(digest.statusLine).toContain("Checks 1/1");

    const discord = discordPayload(digest);
    expect(discord.embeds[0]?.fields[0]?.value).toContain("[PR #2]");
    expect(discord.embeds[0]?.fields[1]?.value).toContain("[PR #5]");
    expect(discord.embeds[0]?.fields[3]?.value).toBe(
      "Review pending drafts first",
    );

    const slack = slackPayload(digest);
    expect(slack.text).toContain("1 verified drafts");
    expect(JSON.stringify(slack.blocks)).toContain(
      "<https://github.com/owner/repo/pull/2|PR #2>",
    );
  });

  it("skips unconfigured channels and posts configured ones with redirect: error", async () => {
    const digest = buildDigest(sampleEvents, sampleApprovals);
    const empty = await sendDigest(digest, {}, vi.fn());
    expect(empty).toEqual({
      sent: [],
      skipped: ["discord", "slack"],
      failed: [],
    });

    const mockFetch = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(null, { status: 204 })),
      );
    const res = await sendDigest(
      digest,
      {
        DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/123/tok_abc",
        SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T1/B2/secret3",
      },
      mockFetch as unknown as typeof fetch,
    );
    expect(res).toEqual({ sent: ["discord", "slack"], skipped: [], failed: [] });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      redirect: "error",
    });
  });

  it("reports HTTP failures cleanly without throwing or leaking URLs", async () => {
    const digest = buildDigest(sampleEvents, sampleApprovals);
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response("err", { status: 404 }));
    const res = await sendDigest(
      digest,
      {
        DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/123/supersecret",
      },
      mockFetch as unknown as typeof fetch,
    );
    expect(res.sent).toEqual([]);
    expect(res.skipped).toEqual(["slack"]);
    expect(res.failed).toEqual([{ channel: "discord", error: "HTTP 404" }]);
  });

  it("truncates oversized lists safely", () => {
    const many: ApprovalItem[] = Array.from({ length: 40 }, (_, i) => ({
      at: "2026-12-22T20:07:35.000Z",
      shift: "shift-1",
      id: "a" + i,
      status: "PENDING_APPROVAL",
      file: "src/module-" + i + ".ts",
      reason: "requires human review (typescript:S1874)",
    }));
    const digest = buildDigest(sampleEvents, many);
    const val = discordPayload(digest).embeds[0]!.fields[2]!.value;
    expect(val.length).toBeLessThanOrEqual(950);
    expect(val).toContain("more");
  });
});
