// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { html, render } from 'lit';
import '../src/components/message-bubble';
import { toClientMessage } from '../src/chat/message-parser';
import type { DeliveryStatus, MessageGroup, StoredMessage } from '../src/types';

// A direct message that got no ACK over a fixed route is resent in flood by
// the backend; the bubble says how that went, and the resend is tagged.

function stored(extra: Partial<StoredMessage>): StoredMessage {
  return {
    id: 'dm-1', sender: 'Me', text: 'ciao', timestamp: '2026-12-03T10:00:00Z',
    message_type: 'direct', outgoing: true, rx_log_data: [], delivery_status: 'sent',
    ack_received: false, ...extra,
  };
}

async function statusText(deliveryStatus: DeliveryStatus): Promise<string> {
  const msg = { ...toClientMessage(stored({})), deliveryStatus };
  const group: MessageGroup = {
    sender: msg.sender, isOutgoing: true, isSystem: false, messages: [msg],
    startTime: msg.timestamp, endTime: msg.timestamp,
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  render(html`<meshcore-message-bubble .group=${group}></meshcore-message-bubble>`, container);
  const bubble = container.querySelector('meshcore-message-bubble') as HTMLElement & { updateComplete: Promise<unknown> };
  await bubble.updateComplete;
  return bubble.shadowRoot!.textContent ?? '';
}

describe('flood resend of unconfirmed direct messages', () => {
  it('maps the stored flood fields', () => {
    expect(toClientMessage(stored({ flood_retry: 'delivered' })).deliveryStatus?.floodRetry).toBe('delivered');
    expect(toClientMessage(stored({ flood_retry_of: 'dm-0' })).deliveryStatus?.floodResend).toBe(true);
    expect(toClientMessage(stored({})).deliveryStatus?.floodResend).toBe(false);
  });

  it('shows a direct message stuck at "pending" for long as No ACK, a fresh one as waiting', () => {
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const fresh = new Date(Date.now() - 30 * 1000).toISOString();
    expect(toClientMessage(stored({ delivery_status: 'pending', timestamp: old })).deliveryStatus?.status).toBe('sent');
    expect(toClientMessage(stored({ delivery_status: 'pending', timestamp: fresh })).deliveryStatus?.status).toBe('pending');
    expect(toClientMessage(stored({ delivery_status: 'pending', timestamp: old, message_type: 'channel' })).deliveryStatus?.status).toBe('pending');
  });

  it('says the original was delivered after the flood resend', async () => {
    const text = await statusText({ status: 'sent', direct: true, ackReceived: false, floodRetry: 'delivered' });
    expect(text).toContain('No ACK · delivered in flood');
  });

  it('says when the flood resend failed too', async () => {
    const text = await statusText({ status: 'sent', direct: true, ackReceived: false, floodRetry: 'failed' });
    expect(text).toContain('not delivered in flood either');
  });

  it('tags the resend itself', async () => {
    const text = await statusText({ status: 'delivered', direct: true, ackReceived: true, floodResend: true });
    expect(text).toContain('Delivered (flood)');
  });
});
