import { test as base, expect, type Page } from "@playwright/test";
import { Backend } from "./backend";

/** `app`: the GUI with the default sample loaded; `backend`: the stand-in for the Rust side. */
/** Answer the page's Tauri calls with `backend`, then load the GUI. */
export async function openApp(page: Page, backend: Backend): Promise<void> {
  await page.exposeFunction("__kizukiInvoke", (cmd: string, args: Record<string, unknown>) => backend.invoke(cmd, args, page));
  await page.goto("/e2e/app.html");
}

export const test = base.extend<{ backend: Backend; app: Page }>({
  backend: async ({}, use, testInfo) => {
    const backend = new Backend(testInfo.outputPath("files"));
    await use(backend);
    backend.dispose();
  },
  app: async ({ page, backend }, use) => {
    await openApp(page, backend);
    await expect(page.locator(".train-badge")).toHaveText("自動推定");
    await expect(page.locator(".busy")).toBeHidden();
    await use(page);
  },
});

export { expect };
