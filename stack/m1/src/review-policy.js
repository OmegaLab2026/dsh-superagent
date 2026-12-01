/** C11: auto-merge is allowed only for this ticket's PR, ready, approved head, <200 lines. */
export function canAutoMerge({ openedForTicket = false, ready = false, approvalsCoverHead = false, additions = 0, deletions = 0, external = false }) {
  return !!openedForTicket && !!ready && !!approvalsCoverHead && additions + deletions < 200 && !external
}

/** B5: GitHub Apps, logins ending in [bot], and Feishu bots count as automated reviewers. */
export function isAutomatedReviewer(actor = '') {
  return /\[bot\]$/i.test(actor) || /^github-actions/i.test(actor) || /(?:^|[-_])bot$/i.test(actor)
}
