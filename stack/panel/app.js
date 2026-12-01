const $ = (id) => document.getElementById(id)
let current = null

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

const TEMPLATES = {
  bug: {
    label: 'Bug 修复',
    text: '修复：<错误现象>\n复现：<步骤>\n期望：<正确结果>\n范围：<文件/模块>\n验收：<测试或检查>',
  },
  research: {
    label: '调研 / 报告',
    text: '调研：<主题>\n要回答：<核心问题>\n产出：<报告/结论>\n引用：<来源要求>\n边界：<不做什么>',
  },
  review: {
    label: '代码评审',
    text: '评审：<对象/PR>\n关注：<风险点>\n产出：<结论 + 问题列表>\n验收：<测试/引用>',
  },
  dev: {
    label: '开发',
    text: '开发：<功能/模块>\n目标：<可验证结果>\n范围：<文件/模块>\n不做：<边界>\n验收：<测试/命令>\n回滚：<步骤>',
  },
  refactor: {
    label: '重构',
    text: '重构：<范围>\n目标：<可维护性/性能/结构>\n不变：<外部行为>\n验收：<测试全绿 + 差异说明>',
  },
  ops: {
    label: '运维 / 排查',
    text: '现象：<故障表现>\n影响：<范围/严重度>\n排查：<日志/指标/命令>\n期望：<恢复标准>\n回滚：<步骤>',
  },
  custom: { label: '自由输入', text: '' },
}

const draft = {
  id: `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  threadKey: `local-${Date.now().toString(36)}`,
}

function taskEvent(text) {
  const first = String(text).trim().split('\n')[0]
  return {
    id: draft.id,
    source: 'local',
    actor: 'me',
    text: String(text),
    title: first,
    threadKey: draft.threadKey,
    addressed: true,
    human: true,
    at: new Date().toISOString(),
    meta: { template: $('template')?.value ?? 'custom' },
  }
}

function updatePreview() {
  const text = $('task-text')?.value.trim() ?? ''
  $('task-preview').textContent = text
    ? JSON.stringify(taskEvent(text), null, 2)
    : '输入需求后，这里显示自动补全的事件字段。'
}

function initComposer() {
  const text = $('task-text')
  const template = $('template')
  const status = $('task-status')
  if (!text || !template) return
  text.value = TEMPLATES[template.value]?.text ?? ''
  text.oninput = updatePreview
  template.onchange = () => {
    const currentText = text.value.trim()
    const known = Object.values(TEMPLATES).some((item) => item.text === currentText)
    if (!currentText || known) text.value = TEMPLATES[template.value]?.text ?? ''
    else status.textContent = '已有内容，点“套用模板”才会替换'
    updatePreview()
  }
  $('apply-template').onclick = () => {
    text.value = TEMPLATES[template.value]?.text ?? ''
    status.textContent = `已套用：${TEMPLATES[template.value]?.label ?? ''}`
    updatePreview()
    text.focus()
  }
  $('task-submit').onclick = async () => {
    const body = text.value.trim()
    if (!body) { status.textContent = '请先输入需求'; text.focus(); return }
    $('task-submit').disabled = true
    status.textContent = '提交中…'
    try {
      const response = await fetch('/api/task', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: body, template: template.value, event: taskEvent(body) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.result?.reason ?? data.result?.code ?? data.reason ?? data.code ?? '提交失败')
      if (data.mode === 'fixture') {
        status.textContent = `演示模式：已生成 ${data.event.id}（decision=${data.result?.decision ?? 'would_accept'}）；接 M1 后才会建票`
      } else {
        status.textContent = `已提交：${data.result?.decision ?? 'ok'}${data.result?.ticketId ? ` · 票 ${data.result.ticketId}` : ''}`
      }
      draft.id = `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      updatePreview()
    } catch (error) {
      status.textContent = `失败：${error.message}`
    } finally {
      $('task-submit').disabled = false
    }
  }
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  const voice = $('voice')
  if (!Recognition) {
    voice.disabled = true
    voice.title = '当前浏览器不支持语音输入，请用 Chrome / Edge'
    return
  }
  let recognition = null
  let listening = false
  let base = ''
  let restarts = 0
  const resetVoice = () => {
    listening = false
    recognition = null
    voice.textContent = '语音输入'
  }
  const stopVoice = () => {
    const current = recognition
    resetVoice()
    status.textContent = '已停止'
    try { current?.stop() } catch { /* already stopped */ }
  }
  voice.onclick = () => {
    if (listening) { stopVoice(); return }
    recognition = new Recognition()
    recognition.lang = 'zh-CN'
    recognition.interimResults = true
    recognition.continuous = true
    base = text.value
    listening = true
    restarts = 0
    voice.textContent = '停止语音'
    status.textContent = '正在听…'
    recognition.onstart = () => { if (listening) status.textContent = '正在听…' }
    recognition.onresult = (event) => {
      let transcript = ''
      for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript
      text.value = `${base}${base ? ' ' : ''}${transcript}`
      updatePreview()
    }
    recognition.onend = () => {
      if (!listening) return
      // Chrome 静音/网络抖动会自动结束；用户没点停止时自动续听，避免“一点就结束”
      if (restarts < 2) {
        restarts += 1
        try {
          recognition.start()
          status.textContent = '正在听…（已自动续听）'
          return
        } catch { /* fall through */ }
      }
      resetVoice()
      status.textContent = '语音中断，点按钮重试'
    }
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' && listening) {
        status.textContent = '没听到声音，继续听…'
        return
      }
      resetVoice()
      status.textContent = `语音失败：${event.error}`
    }
    try { recognition.start() } catch {
      resetVoice()
      status.textContent = '无法启动语音输入'
    }
  }
  updatePreview()
}

async function load() {
  const response = await fetch('/api/queue')
  const data = await response.json()
  const tickets = data.tickets ?? []
  $('wip').textContent = `WIP ${data.wip?.ready ?? tickets.length}/${data.wip?.limit ?? 8}${data.wip?.exceeded ? ' · 超限' : ''}`
  $('count').textContent = `队列 ${tickets.length}`
  $('queue').innerHTML = tickets.length ? tickets.map((ticket) => `
    <button class="row" data-id="${esc(ticket.id)}">
      <span class="tier tier-${esc(ticket.review?.tier ?? 'D')}">${esc(ticket.review?.tier ?? 'D')}</span>
      <span class="title">${esc(ticket.title)}</span>
      <span class="stage">${esc(ticket.stage ?? '')}</span>
    </button>`).join('') : '<p class="empty">队列为空</p>'
  for (const row of document.querySelectorAll('.row')) row.onclick = () => select(tickets.find((ticket) => ticket.id === row.dataset.id))
  select(tickets[0])
  loadRecent()
}

async function loadRecent() {
  const box = $('recent')
  if (!box) return
  try {
    const response = await fetch('/api/tickets')
    const data = await response.json()
    const recent = (data.tickets ?? [])
      .filter((ticket) => ticket.ended)
      .sort((a, b) => String(b.ended?.at ?? '').localeCompare(String(a.ended?.at ?? '')))
      .slice(0, 8)
    if (!recent.length) { box.innerHTML = ''; return }
    box.innerHTML = `<h3>最近完成</h3>${recent.map((ticket) => `
      <button class="row done" data-id="${esc(ticket.id)}">
        <span class="tier tier-${esc(ticket.review?.tier ?? 'A')}">${esc(ticket.review?.tier ?? '—')}</span>
        <span class="title">${esc(ticket.title)}</span>
        <span class="stage">${esc(ticket.ended?.outcome ?? 'ended')}${ticket.review?.decision === 'auto' ? ' · 自动' : ''}</span>
      </button>`).join('')}`
    for (const row of box.querySelectorAll('.row')) {
      row.onclick = () => select(recent.find((ticket) => ticket.id === row.dataset.id))
    }
  } catch { box.innerHTML = '' }
}

function select(ticket) {
  current = ticket ?? null
  if (!ticket) { $('detail').innerHTML = '<p class="empty">选择一张票</p>'; return }
  const card = ticket.card ?? {}
  const scope = ticket.mandate?.scope ?? ''
  const directory = ticket.execution?.directory ?? ''
  const report = ticket.assignments?.at(-1)?.report?.summary ?? ''
  const evidence = (card.evidence?.length ? card.evidence : (ticket.evidence ?? []).map((item) => item.summary)).filter(Boolean)
  const taskBody = ticket.body && ticket.body !== ticket.title
    ? `<dt>任务原文</dt><dd><pre class="task-body">${esc(ticket.body)}</pre></dd>`
    : ''
  $('detail').innerHTML = `
    <article class="card">
      <h2>${esc(ticket.title)} <small>${esc(ticket.review?.tier ?? '')}</small></h2>
      <p class="meta">票号 ${esc(ticket.id)} · 来源 ${esc(ticket.origin?.source ?? '')} / ${esc(ticket.origin?.threadKey ?? '')} · 创建 ${esc(ticket.createdAt ?? '')}</p>
      <p>${esc(card.summary)}</p>
      <dl>
        ${taskBody}
        <dt>任务范围</dt><dd>${esc(scope || '—')}</dd>
        <dt>执行目录</dt><dd>${esc(directory || '—')}</dd>
        <dt>最新报告</dt><dd>${esc(report || '—')}</dd>
        <dt>改动</dt><dd>${esc(card.change?.lines ?? 0)} 行 · ${esc((card.change?.files ?? []).join(', ') || '—')}</dd>
        <dt>为什么</dt><dd>${esc((card.why ?? []).join('；') || '—')}</dd>
        <dt>证据</dt><dd>${esc(evidence.join('；') || '—')}</dd>
        <dt>风险</dt><dd>${esc(card.risk || '—')}</dd>
        <dt>回滚</dt><dd>${esc(card.rollback || '—')}</dd>
        <dt>唯一问题</dt><dd>${esc(card.question || 'approve?')}</dd>
      </dl>
      <div id="artifacts"></div>
      <div class="actions">
        <button id="approve">Approve</button>
        <button id="reject" class="danger">Reject</button>
        <button id="stop">Stop</button>
        <button id="retry">Retry</button>
        <button id="reevaluate">Reevaluate</button>
        <button id="setup">Setup</button>
        <span id="result"></span>
      </div>
    </article>`
  $('approve').onclick = () => decide('approve')
  $('reject').onclick = () => decide('reject')
  $('stop').onclick = () => decide('stop')
  $('retry').onclick = () => decide('retry')
  $('reevaluate').onclick = () => decide('reevaluate')
  $('setup').onclick = () => decide('setup')
  loadArtifacts(ticket.id)
}

async function loadArtifacts(ticketId) {
  const box = $('artifacts')
  if (!box) return
  box.innerHTML = '<p class="empty">加载产出文件…</p>'
  try {
    const response = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}/artifacts`)
    const data = await response.json()
    if (current?.id !== ticketId) return
    if (!response.ok) throw new Error(data.code ?? '读取失败')
    const files = data.files ?? []
    if (!files.length) {
      box.innerHTML = '<p class="empty">没有登记产出文件（execution.directory 为空或目录不存在）</p>'
      return
    }
    box.innerHTML = `<h3>产出 / 修改文件</h3>
      <p class="empty">目录：${esc(data.directory || '—')} · ${files.length} 个文件${files.length > 40 ? '（仅显示前 40）' : ''}</p>
      <ul class="files">${files.slice(0, 40).map((file) => `<li>
        <a href="/api/artifacts/file?path=${encodeURIComponent(file.path)}" target="_blank" rel="noreferrer">${esc(file.path)}</a>
        <span>${esc(file.size)} B</span>
      </li>`).join('')}</ul>`
  } catch (error) {
    if (current?.id === ticketId) box.innerHTML = `<p class="empty">产出文件读取失败：${esc(error.message)}</p>`
  }
}

async function decide(action) {
  if (!current) return
  const reason = action === 'reject' ? (prompt('Reject 原因') ?? '') : ''
  const response = await fetch('/api/decision', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticketId: current.id, action, reason }) })
  const data = await response.json()
  $('result').textContent = response.ok ? `${action} 已提交` : `失败：${data.code ?? 'error'}`
}

async function loadTools() {
  const [settings, decisions, glossary, overview, execution] = await Promise.all([
    fetch('/api/settings').then((response) => response.json()),
    fetch('/api/decisions').then((response) => response.json()),
    fetch('/api/glossary').then((response) => response.json()),
    fetch('/api/overview').then((response) => response.json()).catch(() => ({})),
    fetch('/api/execution').then((response) => response.json()).catch(() => ({ tickets: [] })),
  ])
  renderSettings(settings.settings, settings.history)
  renderDecisions(decisions.decisions)
  renderGlossary(glossary.glossary)
  $('overview-body').innerHTML = `<p>票 ${overview.tickets ?? 0} · ready ${overview.ready ?? 0} · WIP ${overview.wip?.exceeded ? '超限' : '正常'} · ${esc(overview.health?.panel ?? '')}</p>`
  window.__executionTickets = execution.tickets ?? []
  $('execution-body').innerHTML = window.__executionTickets.length
    ? window.__executionTickets.map((ticket) => `<button class="row exec-row" data-exec-id="${esc(ticket.id)}">
        <span class="tier tier-${esc(ticket.review?.tier ?? 'D')}">${esc(ticket.stage ?? '?')}</span>
        <span class="title">${esc(ticket.title)}</span>
        <span class="stage">${esc(ticket.sessionId || '—')}</span>
      </button>`).join('')
    : '<p class="empty">暂无</p>'
  for (const row of document.querySelectorAll('.exec-row')) row.onclick = () => select(window.__executionTickets.find((ticket) => ticket.id === row.dataset.execId))
  for (const button of document.querySelectorAll('#tabs button')) button.onclick = () => {
    const target = button.dataset.tab === 'source' || button.dataset.tab === 'trigger' || button.dataset.tab === 'eval' ? 'queue' : button.dataset.tab
    document.getElementById(target)?.scrollIntoView({ behavior: 'smooth' })
  }
  $('search').oninput = async (event) => {
    const q = event.target.value.trim()
    if (!q) { $('searchResult').innerHTML = ''; return }
    const result = await (await fetch(`/api/search?q=${encodeURIComponent(q)}`)).json()
    const counts = `票 ${result.tickets.length} · 决策 ${result.decisions.length} · 术语 ${result.glossary.length}`
    $('searchResult').innerHTML = `<p class="empty">${esc(counts)}${result.note ? ` · ${esc(result.note)}` : ''}</p>` +
      result.tickets.map((ticket) => `<p>票：${esc(ticket.id)} ${esc(ticket.title)}</p>`).join('')
  }
}

function renderSettings(current, history) {
  $('settings').innerHTML = `
    <label>WIP <input id="set-wip" type="number" value="${esc(current.values.wipLimit)}"></label>
    <label>mode <input id="set-mode" value="${esc(current.values.mode)}"></label>
    <label>prepare <input id="set-prepare" value="${esc(current.values.prepare)}"></label>
    <button id="save-settings">保存</button>
    <div class="hist">${history.map((item) => `<button data-rev="${item.revision}">v${item.revision}</button>`).join('')}</div>
    <p id="settings-result" class="empty"></p>`
  $('save-settings').onclick = async () => {
    const values = { wipLimit: Number($('set-wip').value), mode: $('set-mode').value, prepare: $('set-prepare').value }
    const result = await (await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values }) })).json()
    renderSettings(result.settings, result.history)
  }
  for (const button of document.querySelectorAll('.hist button')) button.onclick = async () => {
    const result = await (await fetch('/api/settings/rollback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: Number(button.dataset.rev) }) })).json()
    renderSettings(result.settings, result.history)
  }
}

function renderDecisions(decisions) {
  $('decisions').innerHTML = decisions.length ? decisions.map((item) => `<p>${esc(item.ticketId)} · ${esc(item.action)} · ${esc(item.policyVersion)}${item.reason ? ` · ${esc(item.reason)}` : ''}</p>`).join('') : '<p class="empty">暂无</p>'
}

function renderGlossary(terms) {
  window.__glossary = terms
  window.__glossaryLang = window.__glossaryLang ?? 'zh'
  const lang = window.__glossaryLang
  $('glossary').innerHTML = terms.map((item) => lang === 'zh'
    ? `<p><strong>${esc(item.zh)}</strong> ${esc(item.term)} — ${esc(item.definition)}</p>`
    : `<p><strong>${esc(item.term)}</strong> ${esc(item.zh)} — ${esc(item.definition)}</p>`).join('')
  const toggle = $('lang-toggle')
  if (toggle && !toggle.onclick) {
    toggle.onclick = () => {
      window.__glossaryLang = window.__glossaryLang === 'zh' ? 'en' : 'zh'
      toggle.textContent = window.__glossaryLang === 'zh' ? 'EN' : '中文'
      renderGlossary(window.__glossary ?? terms)
    }
  }
}

initComposer()
load().catch((error) => { $('queue').innerHTML = `<p class="empty">加载失败：${esc(error.message)}</p>` })
loadTools().catch((error) => { $('settings').innerHTML = `<p class="empty">工具加载失败：${esc(error.message)}</p>` })
