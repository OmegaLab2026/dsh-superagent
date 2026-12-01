/** D2: prompt versions in KV; save, list, read and rollback without touching the control plane. */
export class PromptVersions {
  constructor({ store }) { this.store = store }

  list(name) { return this.store.get(`prompt.versions.${name}`) ?? [] }

  get(name, version) { return this.list(name).find((item) => item.version === version) ?? null }

  save(name, text, { note = '' } = {}) {
    const versions = this.list(name)
    const record = { version: (versions.at(-1)?.version ?? 0) + 1, text: String(text), note, at: new Date().toISOString() }
    this.store.set(`prompt.versions.${name}`, [...versions, record])
    return record
  }

  rollback(name, version) {
    const target = this.get(name, version)
    if (!target) throw new Error(`unknown prompt version: ${version}`)
    return this.save(name, target.text, { note: `rollback from v${version}` })
  }
}
