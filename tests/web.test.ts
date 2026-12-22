// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
it("shows recorded work safely and keeps controls usable on refresh failure", async () => {
  const html = readFileSync("web/desk.html", "utf8");
  const page = new DOMParser().parseFromString(html, "text/html");
  document.body.replaceChildren(...Array.from(page.body.childNodes));
  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!;
  const calls = vi.fn();
  vi.stubGlobal("fetch", calls);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const open = vi.fn();
  HTMLDialogElement.prototype.showModal = open;
  const sample = {
    at: new Date().toISOString(),
    event: "VERIFIED",
    detail: "https://github.com/owner/repo/pull/1",
    cycle: 1,
  };
  const data = {
    mode: "running",
    repo: "a/b",
    activity: [sample],
    drafts: [sample],
    review: [{ at: sample.at, file: "name.ts", reason: "<b>protected</b>" }],
    cycles: 1,
    gate: "OK",
    gateSource: "SONAR_PR",
    reverted: 0,
    next: Date.now() + 2000,
  };
  const reply = (value: unknown) => ({ ok: true, json: async () => value });
  calls.mockResolvedValueOnce(reply(data));
  await import("../web/desk.js");
  await vi.waitFor(() => expect(find("#state").textContent).toBe("On shift"));
  expect(find("#gate").textContent).toBe("PR · OK");
  find("[data-filter=drafts]").click();
  expect(find("#events a").getAttribute("href")).toBe(sample.detail);
  find("[data-filter=review]").click();
  expect(find("#events").textContent).toContain("<b>protected</b>");
  expect(document.querySelector("#events b")).toBeNull();
  calls.mockResolvedValueOnce({ ok: true, text: async () => "# Handover" });
  find("#handover").click();
  await vi.waitFor(() =>
    expect(find("#report-text").textContent).toBe("# Handover"),
  );
  expect(find("#download").hidden).toBe(false);
  calls.mockResolvedValueOnce(
    reply({
      ...data,
      mode: "idle",
      activity: [],
      review: [],
      drafts: [],
      gate: undefined,
      next: undefined,
    }),
  );
  find("#refresh").click();
  await vi.waitFor(() =>
    expect(find("#state").textContent).toBe("No shift yet"),
  );
  find("[data-filter=activity]").click();
  expect(find("#events").textContent).toContain("quiet");
  calls.mockResolvedValueOnce({ ok: false });
  find("#handover").click();
  await vi.waitFor(() =>
    expect(find("#report-text").textContent).toContain("No shift recorded"),
  );
  calls.mockRejectedValueOnce(Error("offline"));
  find("#refresh").click();
  await vi.waitFor(() => expect(find("#state").textContent).toBe("Offline"));
  vi.unstubAllGlobals();
});

it("keeps the interactive owl on a separate landing page", async () => {
  const page = new DOMParser().parseFromString(
    readFileSync("web/index.html", "utf8"),
    "text/html",
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const open = vi.fn();
  HTMLDialogElement.prototype.showModal = open;
  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!;
  await import("../web/home.js");
  expect(document.querySelector("#events")).toBeNull();
  expect(find(".buttons a").getAttribute("href")).toBe("/desk");
  find("#pip").click();
  expect(find("#pip-line").textContent).toContain("Pip");
  document.dispatchEvent(
    new MouseEvent("pointermove", { clientX: 20, clientY: 10 }),
  );
  find("#setup").click();
  expect(open).toHaveBeenCalled();
  vi.unstubAllGlobals();
});
