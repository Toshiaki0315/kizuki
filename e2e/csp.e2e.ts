// The app as it ships: the built pages, served with the Content-Security-Policy of
// tauri.conf.json. The other tests run on Vite's dev server, which cannot use that policy.
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { build } from "vite";
import { Backend, ROOT } from "./backend";
import { expect, test } from "@playwright/test";

const policy = JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).app.security.csp as Record<string, string>;
const CSP = Object.entries(policy)
  .map(([directive, sources]) => `${directive} ${sources}`)
  .join("; ");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const ORIGIN = "http://kizuki.localhost";

test("works under the Content-Security-Policy it ships with", async ({ page }, testInfo) => {
  const outDir = testInfo.outputPath("dist");
  await build({
    root: ROOT,
    logLevel: "warn",
    // Only the harness needs the newer target (it awaits at the top level).
    build: { outDir, emptyOutDir: true, target: "esnext", rollupOptions: { input: join(ROOT, "e2e", "app.html") } },
  });
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = new URL(route.request().url()).pathname;
    const type = TYPES[extname(file)];
    if (!type) return route.fulfill({ status: 404 });
    return route.fulfill({ body: readFileSync(join(outDir, file)), headers: { "content-type": type, "content-security-policy": CSP } });
  });
  const blocked: string[] = [];
  await page.exposeFunction("__blocked", (what: string) => blocked.push(what));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      void (window as unknown as { __blocked(what: string): void }).__blocked(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const backend = new Backend(testInfo.outputPath("files"));
  await page.exposeFunction("__kizukiInvoke", (cmd: string, args: Record<string, unknown>) => backend.invoke(cmd, args, page));
  await page.goto(`${ORIGIN}/e2e/app.html`);

  // Every tab, a run, both charts and the settings dialog.
  await expect(page.locator(".train-badge")).toHaveText("自動推定");
  await expect(page.locator(".chart canvas").first()).toBeVisible();
  await page.locator(".method-picker button").click();
  await expect(page.locator(".threshold-card")).not.toHaveClass(/disabled/);
  await expect(page.locator(".chart canvas")).toHaveCount(2);
  for (const tab of await page.locator(".tabs .tab").all()) await tab.click();
  await page.locator(".topbar button").last().click();
  await expect(page.locator(".body")).toHaveCSS("display", /flex|grid/);
  expect(blocked).toEqual([]);

  // The policy is in force: a script written into the page does not run.
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__injected = true";
    document.body.append(script);
  });
  expect(await page.evaluate(() => "__injected" in window)).toBe(false);
  await expect.poll(() => blocked.length).toBe(1);
  backend.dispose();
});
