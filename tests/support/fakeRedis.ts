// A tiny in-memory stand-in for the Upstash client, shared by every module copy in
// one test so two "serverless instances" see the same store.
// (Module copies are re-created by vi.resetModules, so the shared state lives on globalThis.)
type Entry = { value: unknown; expiresAt?: number };
const shared = ((globalThis as Record<string, unknown>).__fakeRedis ??= {
  store: new Map<string, Entry>(), ops: { sets: 0, evals: 0 }, latencyMs: 0, down: false,
}) as { store: Map<string, Entry>; ops: { sets: number; evals: number }; latencyMs: number; down: boolean };

export class FakeRedis {
  static get store() { return shared.store; }
  static get ops() { return shared.ops; }
  static get latencyMs() { return shared.latencyMs; }
  static set latencyMs(v: number) { shared.latencyMs = v; }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- mirrors the real client's constructor; the fake ignores the config
  constructor(_cfg: unknown) {}
  /** Make every read and write fail, as if Upstash were unreachable. */
  static get down() { return shared.down; }
  static set down(v: boolean) { shared.down = v; }
  static reset() { shared.store.clear(); shared.ops.sets = 0; shared.ops.evals = 0; shared.latencyMs = 0; shared.down = false; }
  private live(key: string) {
    const e = FakeRedis.store.get(key);
    if (e && e.expiresAt && e.expiresAt <= Date.now()) { FakeRedis.store.delete(key); return undefined; }
    return e;
  }
  private async tick() { if (FakeRedis.down) throw new Error("redis down"); if (FakeRedis.latencyMs) await new Promise((r) => setTimeout(r, FakeRedis.latencyMs)); }
  async get<T>(key: string): Promise<T | null> { await this.tick(); const v = this.live(key)?.value; return v === undefined ? null : (JSON.parse(JSON.stringify(v)) as T); }
  async set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) {
    await this.tick();
    FakeRedis.ops.sets++;
    if (opts?.nx && this.live(key)) return null;
    FakeRedis.store.set(key, { value: JSON.parse(JSON.stringify(value)), expiresAt: opts?.ex ? Date.now() + opts.ex * 1000 : undefined });
    return "OK";
  }
  async del(key: string) { return FakeRedis.store.delete(key) ? 1 : 0; }
  async incr(key: string) { const n = Number(this.live(key)?.value ?? 0) + 1; const e = this.live(key); FakeRedis.store.set(key, { value: n, expiresAt: e?.expiresAt }); return n; }
  async expire(key: string, s: number) { const e = this.live(key); if (e) e.expiresAt = Date.now() + s * 1000; return 1; }
  async ttl(key: string) { const e = this.live(key); return e?.expiresAt ? Math.ceil((e.expiresAt - Date.now()) / 1000) : -1; }
  // Only the release script is used: delete the key if it still holds my token.
  async eval(_script: string, keys: string[], args: string[]) {
    FakeRedis.ops.evals++;
    if (this.live(keys[0])?.value === args[0]) { FakeRedis.store.delete(keys[0]); return 1; }
    return 0;
  }
}
