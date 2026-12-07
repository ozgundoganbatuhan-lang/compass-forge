// Module resolution hook: '@forge/api' | '@forge/kvs' | '@forge/resolver' -> ./mocks/*.mjs
const MAP = { '@forge/api': 'api.mjs', '@forge/kvs': 'kvs.mjs', '@forge/resolver': 'resolver.mjs' };
export async function resolve(specifier, context, next) {
  if (MAP[specifier]) return { url: new URL(`./mocks/${MAP[specifier]}`, import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
