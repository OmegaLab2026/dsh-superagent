/** M2-06/07: default executor, full only for >=2 workers or cross-module/long. */
export function canUseFull({ workers = 1, crossModule = false, long = false } = {}) {
  return Number(workers) >= 2 || Boolean(crossModule) || Boolean(long)
}

export function teamPlan(ticket, { workers = 1, crossModule = false, long = false } = {}) {
  const risk = ticket?.risk ?? ticket?.review?.tier ?? 'C'
  const full = risk === 'C' && canUseFull({ workers, crossModule, long })
  const mode = risk === 'C' ? (full ? 'full' : 'executor') : risk === 'B' ? 'lite' : 'off'
  return {
    mode,
    full,
    owner: full ? 'sublead' : 'worker',
    workers: full ? Math.max(2, Number(workers)) : 1,
    tester: true,
    reason: full ? '>=2 workers / cross-module / long' : 'single worker',
  }
}
