import { api } from "./api";

import { store } from "./state";
import { boot, leaveIfConfirmed, syncRecovery, syncUnsaved } from "./work";
import { onMenu } from "./actions";
import { buildLayout, render } from "./render";

export async function startApp(): Promise<void> {
  buildLayout();
  void api.onMenu(onMenu).catch(() => undefined);
  void api.onLeaveRequested(leaveIfConfirmed).catch(() => undefined);
  store.subscribe(render);
  store.subscribe(syncUnsaved);
  store.subscribe(syncRecovery);
  render(store.get());
  await boot();
}
