// Fake @forge/kvs: one in-memory map per process, shared through globalThis so the harness can inspect and reset it.
const store = (globalThis.__forgeKvs ||= new Map());
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const kvs = {
  get: async (key) => clone(store.get(key)),
  set: async (key, value) => { store.set(key, clone(value)); },
  delete: async (key) => { store.delete(key); },
};
export default { kvs };
