import { describe, expect, it } from 'vitest';
import { assistantName, handoff, isValidCustomUrl, MAX_URL } from '../../src/ai/assistants';

describe('handing notes to an AI', () => {
  it('fills in the message where the AI supports it', () => {
    expect(handoff({ id: 'chatgpt' }, 'Summarize & go')).toEqual({ kind: 'open', url: 'https://chatgpt.com/?q=Summarize%20%26%20go', copy: false });
    expect(handoff({ id: 'perplexity' }, 'x')).toMatchObject({ kind: 'open', copy: false });
  });
  it('copies and opens the AI where it does not', () => {
    expect(handoff({ id: 'claude' }, 'x')).toEqual({ kind: 'open', url: 'https://claude.ai/new', copy: true });
    expect(handoff({ id: 'gemini' }, 'x')).toEqual({ kind: 'open', url: 'https://gemini.google.com/app', copy: true });
  });
  it('a message too long for an address is copied, and a new chat opened', () => {
    const h = handoff({ id: 'chatgpt' }, 'a'.repeat(MAX_URL));
    expect(h).toEqual({ kind: 'open', url: 'https://chatgpt.com/', copy: true });
  });
  it('Share sheet and Copy only', () => {
    expect(handoff({ id: 'share' }, 'x')).toEqual({ kind: 'share' });
    expect(handoff({ id: 'copy' }, 'x')).toEqual({ kind: 'copy' });
  });
  it('a custom AI: with %s it is filled in, without it is copied, and only https is opened', () => {
    expect(handoff({ id: 'custom', customName: 'Le Chat', customUrl: 'https://chat.example/?prompt=%s' }, 'hi')).toEqual({ kind: 'open', url: 'https://chat.example/?prompt=hi', copy: false });
    expect(handoff({ id: 'custom', customUrl: 'https://chat.example/new' }, 'hi')).toEqual({ kind: 'open', url: 'https://chat.example/new', copy: true });
    expect(handoff({ id: 'custom', customUrl: 'javascript:alert(1)' }, 'hi')).toEqual({ kind: 'copy' });
    expect(isValidCustomUrl('http://chat.example')).toBe(false);
  });
  it('names', () => {
    expect(assistantName({ id: 'gemini' })).toBe('Gemini');
    expect(assistantName({ id: 'custom', customName: ' DeepSeek ' })).toBe('DeepSeek');
    expect(assistantName({ id: 'share' })).toBe('your AI');
  });
});
