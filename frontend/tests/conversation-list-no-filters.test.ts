// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import '../src/components/conversation-list';
import type { Channel } from '../src/types';

// The Chat and Channels tabs each list one kind of conversation, so the
// list shows no All / Unread / DMs / Channels chips and its own heading.

type List = HTMLElement & {
  conversations: Channel[];
  showFilters: boolean;
  listTitle: string;
  emptyText: string;
  updateComplete: Promise<unknown>;
};

async function mount(conversations: Channel[]): Promise<List> {
  const el = document.createElement('meshcore-conversation-list') as List;
  el.conversations = conversations;
  el.showFilters = false;
  el.listTitle = 'Channels';
  el.emptyText = 'No channels';
  document.body.appendChild(el);
  await el.updateComplete;
  await el.updateComplete;
  return el;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('conversation-list without filters', () => {
  it('hides the filter chips and lists every conversation', async () => {
    const el = await mount([
      { channel_idx: 0, name: 'Public', settings: {} } as Channel,
      { channel_idx: 1, name: '#test', settings: {} } as Channel,
    ]);
    const root = el.shadowRoot!;
    expect(root.querySelector('.filter-bar')).toBeNull();
    expect(root.querySelector('.sidebar-title')!.textContent).toBe('Channels');
    expect(root.querySelectorAll('.conversation-item').length).toBe(2);
  });

  it('shows its own empty text', async () => {
    const el = await mount([]);
    expect(el.shadowRoot!.querySelector('.empty-text')!.textContent!.trim()).toBe('No channels');
  });
});
