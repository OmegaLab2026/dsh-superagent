/** M2-04: bounded worker slots; a human message may take one extra slot. */
export class Slots {
  constructor({ max = 3 } = {}) {
    this.max = max
    this.active = new Map()
  }

  acquire(ticketId, { human = false } = {}) {
    if (this.active.has(ticketId)) return this.active.get(ticketId)
    const limit = this.max + (human ? 1 : 0)
    if (this.active.size >= limit) return null
    const lease = { ticketId, human, slot: this.active.size + 1, at: new Date().toISOString() }
    this.active.set(ticketId, lease)
    return lease
  }

  release(ticketId) {
    return this.active.delete(ticketId)
  }

  status() {
    return { max: this.max, active: this.active.size, free: Math.max(0, this.max - this.active.size), humanExtra: this.active.size > this.max }
  }
}

export const BACKGROUND_AFTER_MS = 5_000
export const MAX_BACKGROUND_MS = 30 * 60 * 1000

export function shouldBackground(elapsedMs, after = BACKGROUND_AFTER_MS) {
  return Number(elapsedMs) >= after
}

export function backgroundExpired(elapsedMs, max = MAX_BACKGROUND_MS) {
  return Number(elapsedMs) >= max
}

/** Retry must reuse the same Session, directory and branch; never start over. */
export function retryContext(ticket) {
  return {
    sessionId: ticket?.execution?.sessionId ?? '',
    directory: ticket?.execution?.directory ?? '',
    branch: ticket?.execution?.branch ?? '',
  }
}

/** The first action after a crash is to inspect, not to re-dispatch. */
export function recoveryNote(ticket) {
  const context = retryContext(ticket)
  return [
    `ticket=${ticket?.id ?? ''}`,
    `directory=${context.directory || '(none)'}`,
    `branch=${context.branch || '(none)'}`,
    `session=${context.sessionId || '(none)'}`,
    'before re-dispatch: verify directory, git status, GitHub PR state and seen.json; do not duplicate the assignment',
  ].join('\n')
}
