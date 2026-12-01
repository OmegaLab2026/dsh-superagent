/** D1/D3/D4: team prompt keys, length guard, tool allowlist and priority chain. */
export const PROMPT_KEYS = [
  'ticketId', 'title', 'body', 'scope', 'writeScopes', 'evidence', 'question',
  'mode', 'owner', 'worker', 'planner', 'tester', 'branch', 'directory',
  'policyVersion', 'stage',
]

export const TEAM_PROMPTS = {
  worker: 'Task as the requester wrote it:\n{{body}}\n\nTicket: {{ticketId}}\nTitle: {{title}}\nMode: {{mode}}\nScope: {{scope}}\nWrite scopes: {{writeScopes}}\nEvidence: {{evidence}}\nQuestion: {{question}}\nDeliverables: write every artifact under {{writeScopes}}; the run is machine-checked against the files left there.',
  sublead: 'You are sublead for {{ticketId}}. Plan {{title}}, split scope {{scope}}, and integrate workers {{worker}}.',
  tester: 'Independently verify {{ticketId}} against {{evidence}}; do not edit code; verdict in text.',
}

export const TOOL_ALLOWLIST = ['m2_shell', 'm2_status']

export function renderPrompt(template, values = {}) {
  return String(template).replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
    const value = values[key]
    if (Array.isArray(value)) return value.join(', ')
    return value == null ? '' : String(value)
  })
}

export function validatePrompt(text, { maxWords = Infinity } = {}) {
  const words = String(text).trim().split(/\s+/).filter(Boolean).length
  return { ok: words <= maxWords, words, maxWords }
}

export function resolvePriority(input = {}) {
  for (const key of ['tool', 'builtin', 'rule', 'team', 'external']) {
    if (input[key] !== undefined) return { source: key, value: input[key] }
  }
  return { source: 'none', value: undefined }
}
