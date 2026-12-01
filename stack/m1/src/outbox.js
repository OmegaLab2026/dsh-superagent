import { newId, nowIso } from './domain.js'

/** Outbox receipts: a message is recorded before it is sent, and settles after. */
export class Outbox {
  constructor({ store, effects, clock = Date, transport = async () => ({ ok: true }) }) {
    this.store = store
    this.effects = effects
    this.clock = clock
    this.transport = transport
    if (effects) {
      effects.handle('reply', async (payload) => {
        const receipt = this.store.outbox.get(payload.id)
        if (!receipt || receipt.status !== 'pending') return
        await this.transport(receipt)
        this.store.outbox.settle(payload.id, 'sent')
      })
    }
  }

  send({ ticketId, channel, text, kind = 'reply' }) {
    const receipt = { id: newId('m'), ticketId, channel, text, kind, status: 'pending', at: nowIso(this.clock) }
    this.store.atomic(() => {
      this.store.outbox.add(receipt)
      this.effects?.enqueue('reply', receipt.id, { id: receipt.id })
    })
    return receipt
  }

  list(status) { return this.store.outbox.list(status) }

  /** H5: unread messages are pending receipts; ack removes them, replay requeues. */
  unread() { return this.list('pending') }
  ack(id) { return this.store.outbox.settle(id, 'sent') }
  replay(id) {
    const receipt = this.store.outbox.get(id)
    if (!receipt) return false
    this.store.outbox.settle(id, 'pending')
    this.effects?.enqueue('reply', id, { id })
    return true
  }

  markDropped(id) { return this.store.outbox.settle(id, 'dropped') }

  withdraw(id) { return this.store.outbox.withdraw(id) }
}
