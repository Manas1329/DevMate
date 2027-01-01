import type { Turn } from '../../agent/ChatSession';
import type { ConversationSummary } from '../../storage/ConversationRepository';

export const MODES = ['ask', 'edit', 'agent'] as const;
export type Mode = (typeof MODES)[number];
export const CONTEXT_SIZES = [4096, 8192];

export type FromWebview =
  | { type: 'ready' | 'stop' | 'newChat' | 'testModel' | 'apply' | 'reject' | 'diff' }
  | { type: 'setMode'; mode: Mode }
  | { type: 'setContext'; size: number }
  | { type: 'debug' | 'send' | 'copy' | 'loadChat' | 'deleteChat' | 'setModel'; text: string };

export interface State {
  type: 'state'; mode: Mode; workspace: string | null; busy: boolean; turns: Turn[];
  model: string; models: string[]; numCtx: number; report: string;
  chats: ConversationSummary[]; chatId: string;
  proposal: { label: string; isNew: boolean } | null;
}
export type ToWebview = State | { type: 'delta'; text: string } | { type: 'status'; text: string };

/** Webview messages are untrusted input: return null for anything unexpected. */
export function parseWebviewMessage(raw: unknown): FromWebview | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { type, mode, text, size } = raw as Record<string, unknown>;
  switch (type) {
    case 'ready': case 'stop': case 'newChat': case 'testModel': case 'apply': case 'reject': case 'diff':
      return { type };
    case 'setMode':
      return MODES.includes(mode as Mode) ? { type, mode: mode as Mode } : null;
    case 'setContext':
      return CONTEXT_SIZES.includes(size as number) ? { type, size: size as number } : null;
    case 'send': case 'copy': case 'loadChat': case 'deleteChat': case 'setModel':
      return typeof text === 'string' && text.trim() && text.length <= 100_000 ? { type, text } : null;
    case 'debug': // the description is optional
      return typeof text === 'string' && text.length <= 100_000 ? { type, text } : null;
    default:
      return null;
  }
}
