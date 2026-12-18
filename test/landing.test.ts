import { describe, expect, it } from "vite-plus/test";
import { landingPage } from "../server/services/landing";

describe("landing page", () => {
  it("is HTML with a locked-down content security policy", async () => {
    const res = landingPage();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("has no script, external request or analytics", async () => {
    const html = await landingPage().text();
    expect(html).not.toMatch(/<script|<img|<iframe|<link(?! rel="canonical")/i);
    expect(html).not.toMatch(/src="https?:/i);
  });

  it("has one h1, a language and an accessible diagram", async () => {
    const html = await landingPage().text();
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('role="img"');
  });

  it("avoids em dashes and filler words", async () => {
    const html = await landingPage().text();
    expect(html).not.toMatch(/—|seamless|powerful|revolutionary/i);
  });
});
