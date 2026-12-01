/** M2-01: the Executor port and a fake implementation; no DSH Session here. */
import { teamPlan } from './team-mode.js'
import { PROMPT_KEYS, TEAM_PROMPTS, TOOL_ALLOWLIST, renderPrompt, resolvePriority, validatePrompt } from './prompts.js'

export function buildAssignment(ticket, assignment) {
  const plan = teamPlan(ticket)
  const team = ticket.team?.full ? { ...plan, ...ticket.team } : plan
  const values = {
    ticketId: ticket.id,
    title: ticket.title,
    body: ticket.body || ticket.title,
    scope: ticket.mandate?.scope ?? 'ticket-scope',
    writeScopes: [ticket.execution?.directory ?? `work/${ticket.id}`],
    evidence: ['tests or citations pass', 'changed files listed', 'one-step rollback'],
    question: ticket.review?.question ?? 'approve?',
    mode: ticket.team?.mode && ticket.team.mode !== 'off' ? ticket.team.mode : plan.mode,
    owner: plan.owner,
    worker: `worker-${ticket.id}`,
    planner: `planner-${ticket.id}`,
    tester: `tester-${ticket.id}`,
    branch: ticket.execution?.branch ?? '',
    directory: ticket.execution?.directory ?? '',
    policyVersion: ticket.mandate?.policyVersion ?? '',
    stage: ticket.stage ?? '',
  }
  const env = {
    DSH_SUPERAGENT_TICKET: ticket.id,
    DSH_SUPERAGENT_DIRECTORY: ticket.execution?.directory ?? '',
    DSH_SUPERAGENT_REPO: ticket.repo ?? ticket.origin?.repo ?? '',
    DSH_SUPERAGENT_PR: ticket.execution?.pr?.url ?? '',
    DSH_SUPERAGENT_BRANCH: ticket.execution?.branch ?? '',
  }
  const promptChoice = resolvePriority({ rule: ticket.rulePrompt, team: TEAM_PROMPTS.worker })
  const basePrompt = renderPrompt(promptChoice.value, values)
  const prompt = `${basePrompt}\nAllowed tools: ${TOOL_ALLOWLIST.join(', ')}`
  const length = validatePrompt(prompt)
  return {
    ticketId: ticket.id,
    assignmentId: assignment?.id,
    title: ticket.title,
    mode: values.mode,
    team,
    prompt,
    promptSource: promptChoice.source,
    promptKeys: PROMPT_KEYS,
    promptLength: length,
    allowedTools: TOOL_ALLOWLIST,
    env,
    artifactContract: ticket.artifactContract ?? null,
    recoveryNote: ticket.recoveryNote ?? assignment?.recoveryNote ?? null,
    scope: ticket.mandate?.scope ?? 'ticket-scope',
    writeScopes: [ticket.execution?.directory ?? `work/${ticket.id}`],
    evidence: [
      'tests or citations pass',
      'changed files listed',
      'one-step rollback',
    ],
    question: ticket.review?.question ?? 'approve?',
  }
}

export class ExecutorPort {
  async launch(_assignment) { throw new Error('launch is not implemented') }
  async stop(_ticketId) { throw new Error('stop is not implemented') }
  async deliver(_ticketId, _input) { throw new Error('deliver is not implemented') }
}

/** Records calls; onReport lets a test or a real adapter report back into the Engine. */
export class FakeExecutor extends ExecutorPort {
  constructor({ onReport = null } = {}) {
    super()
    this.onReport = onReport
    this.launched = []
    this.stopped = []
    this.delivered = []
  }

  async launch(assignment) {
    this.launched.push(assignment)
    if (this.onReport) await this.onReport(assignment)
  }

  async stop(ticketId) { this.stopped.push(ticketId) }

  async deliver(ticketId, input) { this.delivered.push({ ticketId, input }) }
}
