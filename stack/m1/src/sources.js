/** A1: a source registry with kind + instance + read position. */
export class SourceRegistry {
  constructor() {
    this.sources = new Map()
  }

  register(source) {
    const kind = source.kind ?? source.source
    if (!kind) throw new Error('source.kind is required')
    this.sources.set(kind, { kind, instance: source.instance ?? kind, identity: source.identity ?? kind, enabled: source.enabled !== false })
    return this
  }

  get(kind) { return this.sources.get(kind) }
  list() { return [...this.sources.values()] }
  has(kind) { return this.sources.has(kind) }

  recordRead(store, kind, event) {
    store.set(`source.read.${kind}`, { eventId: event.id, at: event.at ?? new Date().toISOString(), instance: this.get(kind)?.instance ?? kind })
  }
}

export function defaultSources() {
  return new SourceRegistry()
    .register({ kind: 'local', instance: 'local', identity: 'local:me' })
    .register({ kind: 'github', instance: 'github.com', identity: 'github:me' })
}
