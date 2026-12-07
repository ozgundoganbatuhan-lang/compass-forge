// Fake @forge/resolver: collects define() handlers; getDefinitions() returns them by name.
export default class Resolver {
  constructor() { this.defs = {}; }
  define(name, fn) { this.defs[name] = fn; return this; }
  getDefinitions() { return this.defs; }
}
