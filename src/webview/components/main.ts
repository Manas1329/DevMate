import { CONTEXT_SIZES, Mode, MODES, ToWebview } from '../messages/protocol';
import type { Turn } from '../../agent/ChatSession';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

const SECTIONS = ['Chat', 'Projects', 'Master Prompt', 'Memory', 'Settings'];
const MODE_HELP: Record<Mode, string> = {
  ask: 'Reads your project to answer. Changes nothing.',
  edit: 'Create or change a file, or create a small project. You approve before writing.',
  agent: 'Agent tasks are not built yet, so this only chats.',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
function button(text: string, action: () => void): HTMLButtonElement {
  const node = el('button', text);
  node.onclick = action;
  return node;
}

// Built once, so typing is never lost when state updates arrive.
const nav = document.querySelector('nav')!;
const main = document.querySelector('main')!;
const chat = el('div');
const other = el('p', '', 'muted');
const settings = el('div');
const chats = el('select');
const remove = button('Delete', () => vscode.postMessage({ type: 'deleteChat', text: chats.value }));
const models = el('select');
const sizes = el('select');
const test = button('Test model at 4K and 8K', () => vscode.postMessage({ type: 'testModel' }));
const report = el('pre');
const master = el('div');
const specText = el('textarea');
specText.rows = 8;
specText.placeholder = 'Paste a specification, or import a file';
const specs = el('select');
const specInfo = el('p', '', 'muted');
const openSpec = button('Open requirements', () => vscode.postMessage({ type: 'specReview', text: specs.value }));
const approve = button('Approve list', () => vscode.postMessage({ type: 'specApprove', text: specs.value }));
let specList: { id: string; name: string; total: number; approved: boolean }[] = [];
const describeSpec = () => {
  const s = specList.find((x) => x.id === specs.value);
  openSpec.disabled = approve.disabled = !s;
  specInfo.textContent = s ? `${s.total} requirements, ${s.approved ? 'approved. Building them comes next (5b).' : 'awaiting your approval.'}` : 'No specifications yet.';
};
specs.onchange = describeSpec;
const specButtons = el('div', '', 'actions');
specButtons.append(button('Create from text', () => vscode.postMessage({ type: 'specText', text: specText.value })),
  button('Import file', () => vscode.postMessage({ type: 'specImport' })));
const reviewButtons = el('div', '', 'actions');
reviewButtons.append(specs, openSpec, approve);
master.append(specText, specButtons, reviewButtons, specInfo);
master.hidden = true;
const review = el('div', '', 'actions');
const reviewText = el('span');
review.append(reviewText, button('View diff', () => vscode.postMessage({ type: 'diff' })),
  button('Apply', () => vscode.postMessage({ type: 'apply' })), button('Reject', () => vscode.postMessage({ type: 'reject' })));
review.hidden = true;
const header = el('p', '', 'muted');
const log = el('div');
const select = el('select');
const help = el('p', '', 'muted');
const input = el('textarea');
const send = button('Send', submit);
const stop = button('Stop', () => vscode.postMessage({ type: 'stop' }));
const fresh = button('New chat', () => vscode.postMessage({ type: 'newChat' }));

let busy = false;
let ticker: number | undefined;
let turns: Turn[] = [];

for (const value of MODES) {
  const option = el('option', value[0].toUpperCase() + value.slice(1));
  option.value = value;
  select.append(option);
}
select.setAttribute('aria-label', 'Mode');
select.onchange = () => vscode.postMessage({ type: 'setMode', mode: select.value });
input.rows = 3;
input.placeholder = 'Ask a coding question';
input.setAttribute('aria-label', 'Message');
input.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
};
const actions = el('div', '', 'actions');
const debug = button('Debug', () => { vscode.postMessage({ type: 'debug', text: input.value }); });
const revert = button('Undo', () => vscode.postMessage({ type: 'undo' }));
actions.append(select, send, debug, revert, stop, fresh);
chats.setAttribute('aria-label', 'Saved conversations');
chats.onchange = () => { if (chats.value) vscode.postMessage({ type: 'loadChat', text: chats.value }); };
models.onchange = () => vscode.postMessage({ type: 'setModel', text: models.value });
sizes.onchange = () => vscode.postMessage({ type: 'setContext', size: Number(sizes.value) });
const historyRow = el('div', '', 'actions');
historyRow.append(chats, remove);
const modelLabel = el('label', 'Model ');
modelLabel.append(models);
const sizeLabel = el('label', 'Context window ');
sizeLabel.append(sizes);
settings.append(el('p').appendChild(modelLabel).parentElement!, el('p').appendChild(sizeLabel).parentElement!, test, report);
chat.append(header, historyRow, log, review, input, actions, help);
main.append(chat, settings, master, other);

function fill(select: HTMLSelectElement, items: [string, string][], value: string): void {
  select.replaceChildren(...items.map(([key, label]) => {
    const option = el('option', label);
    option.value = key;
    return option;
  }));
  select.value = value;
}

function submit(): void {
  if (busy || !input.value.trim()) return;
  vscode.postMessage({ type: 'send', text: input.value });
  input.value = '';
}

function show(section: string): void {
  nav.replaceChildren(...SECTIONS.map((name) => {
    const tab = button(name, () => show(name));
    tab.setAttribute('aria-current', String(name === section));
    return tab;
  }));
  chat.hidden = section !== 'Chat';
  settings.hidden = section !== 'Settings';
  master.hidden = section !== 'Master Prompt';
  other.hidden = ['Chat', 'Settings', 'Master Prompt'].includes(section);
  other.textContent = `${section} is not built yet.`;
}

function turnView(turn: Turn): HTMLElement {
  const box = el('article', '', turn.role);
  box.append(el('strong', turn.role === 'user' ? 'You' : 'DevMate'));
  // Odd-numbered parts are fenced code blocks. Model text is only ever set as text, never HTML.
  turn.content.split('```').forEach((part, i) => {
    if (i % 2 === 0) {
      if (part.trim()) box.append(el('div', part.trim(), 'text'));
      return;
    }
    const code = part.replace(/^[^\n]*\n/, '');
    box.append(button('Copy code', () => vscode.postMessage({ type: 'copy', text: code })), el('pre', code));
  });
  if (turn.note) box.append(el('small', turn.note, 'muted'));
  return box;
}

window.addEventListener('message', ({ data }: MessageEvent<ToWebview>) => {
  if (data.type === 'status') {
    const started = Date.now();
    window.clearInterval(ticker);
    const tick = () => (help.textContent = `${data.text} (${Math.round((Date.now() - started) / 1000)} s)`);
    tick();
    ticker = window.setInterval(tick, 1000);
    return;
  }
  if (data.type === 'delta') {
    const last = turns[turns.length - 1];
    if (!last) return;
    last.content += data.text;
    log.lastElementChild?.replaceWith(turnView(last));
  } else {
    ({ busy, turns } = data);
    if (!busy) window.clearInterval(ticker);
    header.textContent = `Model: ${data.model}. ${data.workspace ? `Workspace: ${data.workspace}` : 'No folder open'}`;
    select.value = data.mode;
    help.textContent = busy ? 'Generating. The first reply can be slow while the model loads.' : MODE_HELP[data.mode];
    send.disabled = busy;
    debug.disabled = busy;
    revert.disabled = busy || !data.canUndo;
    stop.disabled = !busy;
    log.replaceChildren(...turns.map(turnView));
    const saved = data.chats.some((c) => c.id === data.chatId);
    fill(chats, [['', 'Current chat'], ...data.chats.map((c): [string, string] => [c.id, c.title])], saved ? data.chatId : '');
    remove.disabled = !saved;
    const names = data.models.includes(data.model) ? data.models : [data.model, ...data.models];
    fill(models, names.map((m): [string, string] => [m, m]), data.model);
    fill(sizes, CONTEXT_SIZES.map((n): [string, string] => [String(n), String(n)]), String(data.numCtx));
    const chosen = specs.value;
    specList = data.specs;
    fill(specs, specList.map((s): [string, string] => [s.id, s.name]), specList.some((s) => s.id === chosen) ? chosen : specList[0]?.id ?? '');
    describeSpec();
    review.hidden = !data.proposal || busy;
    reviewText.textContent = data.proposal ? `${data.proposal.isNew ? 'New file' : 'Change'}: ${data.proposal.label}` : '';
    report.textContent = data.report || 'Not tested in this session.';
  }
  window.scrollTo(0, document.body.scrollHeight);
});

show('Chat');
vscode.postMessage({ type: 'ready' });
