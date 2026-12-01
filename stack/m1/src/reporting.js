/** I2: one weekly report from ticket/record facts; no model call. */
export function weeklyReport({ tickets = [], records = [], now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  const recent = tickets.filter((ticket) => new Date(ticket.createdAt ?? 0) >= cutoff)
  const ready = recent.filter((ticket) => ticket.assignments?.at(-1)?.report?.state === 'ready')
  const reviewMinutes = records.filter((record) => record.reviewedAt && new Date(record.reviewedAt) >= cutoff).map((record) => Number(record.minutes ?? 0))
  const accepted = records.filter((record) => record.accepted)
  const escaped = accepted.filter((record) => record.escaped)
  const rework = recent.filter((ticket) => (ticket.assignments ?? []).filter((assignment) => assignment.retried || assignment.resumed).length > 0).length
  return {
    window: { from: cutoff.toISOString(), to: new Date(now).toISOString() },
    tickets: recent.length,
    ready: ready.length,
    reviewMinutes: reviewMinutes.reduce((sum, value) => sum + value, 0),
    reviewCount: reviewMinutes.length,
    escape: { accepted: accepted.length, bad: escaped.length, rate: accepted.length ? escaped.length / accepted.length : 0 },
    rework,
    queueAgeHours: ready.length ? ready.reduce((sum, ticket) => sum + Math.max(0, (now - new Date(ticket.createdAt ?? now)) / 36e5), 0) / ready.length : 0,
  }
}
