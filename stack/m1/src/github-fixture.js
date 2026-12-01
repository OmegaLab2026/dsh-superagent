/** M3-03: offline GitHub fixture -> event envelope -> Engine; no network. */
export function fixtureEvents(fixture = {}) {
  const events = []
  for (const item of fixture.notifications ?? []) {
    if (item.addressedByEdit) continue
    events.push({
      id: `github:${item.repo}#${item.number}:${item.kind ?? 'comment'}:${item.id}`,
      source: 'github',
      actor: item.actor,
      text: item.text ?? '',
      threadKey: `github:${item.repo}#${item.number}`,
      addressed: item.addressed !== false,
      human: item.bot !== true,
      bot: item.bot === true,
      at: item.at ?? new Date().toISOString(),
      meta: { url: item.url, repo: item.repo, number: item.number },
    })
  }
  return events
}

export function ingestFixture({ fixture, engine, store }) {
  const processed = []
  let skipped = 0
  for (const event of fixtureEvents(fixture)) {
    if (store.dispositions.get(event.id)) { skipped++; continue }
    processed.push({ id: event.id, disposition: engine.receive(event) })
  }
  return { processed, skipped }
}
