/** B8: a bounded, priority-ordered evaluation queue with timeout and health. */
export class EvalQueue {
  constructor({ evaluate = async (event) => ({ event }), timeoutMs = 5000, concurrency = 1, clock = Date } = {}) {
    this.evaluate = evaluate
    this.timeoutMs = timeoutMs
    this.concurrency = concurrency
    this.clock = clock
    this.queue = []
    this.running = 0
    this.health = { ok: 0, timeout: 0, error: 0 }
  }

  enqueue(event, { priority = 0 } = {}) {
    return new Promise((resolve) => {
      this.queue.push({ event, priority, resolve, at: this.clock.now ? this.clock.now() : this.clock() })
      this.queue.sort((a, b) => b.priority - a.priority || a.at - b.at)
      this.drain()
    })
  }

  async drain() {
    while (this.running < this.concurrency && this.queue.length) {
      const item = this.queue.shift()
      this.running++
      this.runOne(item).finally(() => { this.running--; this.drain() })
    }
  }

  async runOne(item) {
    let timer
    try {
      const result = await Promise.race([
        Promise.resolve(this.evaluate(item.event)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('eval_timeout')), this.timeoutMs) }),
      ])
      this.health.ok++
      item.resolve({ ...result, status: 'ok' })
    } catch (error) {
      const timeout = String(error?.message) === 'eval_timeout'
      this.health[timeout ? 'timeout' : 'error']++
      item.resolve({ decision: 'unavailable', reason: timeout ? 'eval_timeout' : String(error?.message ?? error), status: timeout ? 'timeout' : 'error' })
    } finally {
      clearTimeout(timer)
    }
  }

  status() { return { ...this.health, queued: this.queue.length, running: this.running, timeoutMs: this.timeoutMs, concurrency: this.concurrency } }
}
