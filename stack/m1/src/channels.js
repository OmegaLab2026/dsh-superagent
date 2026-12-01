/** A5: one Channel surface for ack / reply / PR / review. */
export class ChannelRegistry {
  constructor() { this.channels = new Map() }

  register(kind, channel) {
    if (!kind || !channel) throw new Error('channel kind and implementation are required')
    this.channels.set(kind, channel)
    return this
  }

  get(kind) { return this.channels.get(kind) }
  list() { return [...this.channels.keys()] }

  async send({ channel, kind, payload }) {
    const target = this.channels.get(channel)
    if (!target) return { ok: false, reason: `no channel: ${channel}` }
    const fn = target[kind]
    if (typeof fn !== 'function') return { ok: false, reason: `no channel method: ${kind}` }
    return { ok: true, result: await fn.call(target, payload) }
  }
}

export class MemoryChannel {
  constructor() { this.calls = [] }
  async ack(payload) { this.calls.push({ kind: 'ack', payload }); return { ok: true } }
  async reply(payload) { this.calls.push({ kind: 'reply', payload }); return { ok: true } }
  async pr(payload) { this.calls.push({ kind: 'pr', payload }); return { ok: true } }
  async review(payload) { this.calls.push({ kind: 'review', payload }); return { ok: true } }
}

export function defaultChannels() {
  return new ChannelRegistry()
    .register('local', new MemoryChannel())
    .register('github', new MemoryChannel())
}
