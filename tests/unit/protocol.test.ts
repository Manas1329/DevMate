import { describe, expect, it } from 'vitest';
import { parseWebviewMessage } from '../../src/webview/messages/protocol';

describe('parseWebviewMessage', () => {
  it('accepts known messages', () => {
    expect(parseWebviewMessage({ type: 'ready' })).toEqual({ type: 'ready' });
    expect(parseWebviewMessage({ type: 'setMode', mode: 'edit' })).toEqual({ type: 'setMode', mode: 'edit' });
  });
  it('rejects anything else', () => {
    for (const bad of [null, 'ready', {}, { type: 'run' }, { type: 'setMode', mode: 'root' }, { type: 'setContext', size: 99 }]) {
      expect(parseWebviewMessage(bad)).toBeNull();
    }
  });
});
