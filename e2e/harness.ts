// Runs the real frontend in a browser: Tauri's IPC is mocked and each command is answered by the
// Node test backend (e2e/backend.ts), which runs the real Python engine.
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";

type Reply = { value: unknown } | { error: string };

declare global {
  interface Window {
    /** Exposed by the Playwright fixture (page.exposeFunction). */
    __kizukiInvoke(cmd: string, args: unknown): Promise<Reply>;
    /** Lets the backend send events (compare-progress, menu) to the page. */
    __kizukiEmit(event: string, payload: unknown): Promise<void>;
  }
}

mockIPC(
  async (cmd, args) => {
    const reply = await window.__kizukiInvoke(cmd, args ?? {});
    // Tauri rejects with the command's error string; keep that shape.
    if ("error" in reply) throw reply.error;
    return reply.value;
  },
  { shouldMockEvents: true },
);
window.__kizukiEmit = (event, payload) => emit(event, payload);

await import("../src/main");
