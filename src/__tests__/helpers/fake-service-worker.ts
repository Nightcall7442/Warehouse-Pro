import { vi } from "vitest";

/** Служебный работник браузера — ровно то, чем пользуется app-update. */
export class FakeWorker extends EventTarget {
  state: string;
  posted: unknown[] = [];
  constructor(state: string) { super(); this.state = state; }
  postMessage(m: unknown) { this.posted.push(m); }
  become(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
}
export class FakeRegistration extends EventTarget {
  active: FakeWorker | null = new FakeWorker("activated");
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn(async () => {});
  /** Сервер отдал новую версию, и она установилась. */
  release() {
    const sw = new FakeWorker("installing");
    this.installing = sw;
    this.dispatchEvent(new Event("updatefound"));
    this.installing = null; this.waiting = sw;
    sw.become("installed");
    return sw;
  }
}
