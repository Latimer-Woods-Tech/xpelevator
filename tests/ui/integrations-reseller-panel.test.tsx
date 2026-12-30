/**
 * UI tests for the Operator Integrations & Reseller Console panel
 * (src/components/IntegrationsResellerPanel.tsx).
 *
 * Environment: happy-dom
 */
// @vitest-environment happy-dom

/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { FeedbackProvider } from '@/components/ui/feedback';
import { SCENARIO_PACKS } from '@/lib/scenario-packs';
import { IntegrationsResellerPanel } from '@/components/IntegrationsResellerPanel';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
  } as Response;
}

const EXISTING_ENDPOINTS = [
  {
    id: 'wh-1',
    orgId: 'org-1',
    url: 'https://hooks.partner.example/xpe',
    secretPreview: 'whsec_xpe_1234…abcd',
    events: ['session.scored', 'certificate.earned'],
    active: true,
    createdAt: '2026-12-20T00:00:00.000Z',
  },
];

function renderPanel() {
  return render(
    <FeedbackProvider>
      <IntegrationsResellerPanel />
    </FeedbackProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});

describe('IntegrationsResellerPanel', () => {
  it('loads and displays masked webhooks from GET /api/webhooks', async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url === '/api/webhooks') {
        return jsonResponse({ endpoints: EXISTING_ENDPOINTS });
      }
      return jsonResponse({});
    });
    // @ts-expect-error – install stub on test global
    globalThis.fetch = fetchSpy;

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('https://hooks.partner.example/xpe')).toBeInTheDocument();
    });
    expect(screen.getByText('whsec_xpe_1234…abcd')).toBeInTheDocument();
    // Each subscribed event appears in the checkbox label AND as a badge on the endpoint row
    expect(screen.getAllByText('session.scored')).toHaveLength(2);
    expect(screen.getAllByText('certificate.earned')).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledWith('/api/webhooks');
  });

  it('creates a new webhook via POST /api/webhooks and displays the one-time signing secret', async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/webhooks' && (!init || !init.method || init.method === 'GET')) {
        return jsonResponse({ endpoints: [] });
      }
      if (url === '/api/webhooks' && init?.method === 'POST') {
        return jsonResponse(
          {
            endpoint: {
              id: 'wh-new',
              orgId: 'org-1',
              url: 'https://api.client.example/hooks',
              secretPreview: 'whsec_xpe_9999…ffff',
              events: ['session.scored', 'audition.completed'],
              active: true,
              createdAt: '2026-12-28T00:00:00.000Z',
            },
            signingSecret: 'whsec_xpe_9999888877776666555544443333222211110000ffff',
          },
          201,
        );
      }
      return jsonResponse({});
    });
    // @ts-expect-error – install stub on test global
    globalThis.fetch = fetchSpy;

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText(/No webhooks connected yet/i)).toBeInTheDocument();
    });

    const urlInput = screen.getByLabelText(/Webhook URL/i);
    fireEvent.change(urlInput, { target: { value: 'https://api.client.example/hooks' } });

    // Uncheck certificate.earned so only session.scored & audition.completed are sent
    const certCheckbox = screen.getByLabelText('certificate.earned');
    fireEvent.click(certCheckbox);

    fireEvent.click(screen.getByRole('button', { name: 'Add Webhook' }));

    await waitFor(() => {
      expect(
        screen.getByText('whsec_xpe_9999888877776666555544443333222211110000ffff'),
      ).toBeInTheDocument();
    });

    const postCall = fetchSpy.mock.calls.find(
      ([url, init]) => url === '/api/webhooks' && init?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String(postCall![1]!.body))).toEqual({
      url: 'https://api.client.example/hooks',
      events: ['session.scored', 'audition.completed'],
    });
    expect(screen.getByRole('button', { name: /Copy Secret/i })).toBeInTheDocument();
    expect(screen.getByText('https://api.client.example/hooks')).toBeInTheDocument();
  });

  it('deletes a webhook via DELETE /api/webhooks?id=...', async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/webhooks' && (!init || !init.method || init.method === 'GET')) {
        return jsonResponse({ endpoints: EXISTING_ENDPOINTS });
      }
      if (url === '/api/webhooks?id=wh-1' && init?.method === 'DELETE') {
        return jsonResponse({ deleted: true });
      }
      return jsonResponse({});
    });
    // @ts-expect-error – install stub on test global
    globalThis.fetch = fetchSpy;

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('https://hooks.partner.example/xpe')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.queryByText('https://hooks.partner.example/xpe')).not.toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith('/api/webhooks?id=wh-1', { method: 'DELETE' });
  });

  it('triggers Stripe Connect onboarding via POST /api/billing/connect/onboard', async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/webhooks') {
        return jsonResponse({ endpoints: [] });
      }
      if (url === '/api/billing/connect/onboard' && init?.method === 'POST') {
        return jsonResponse({
          accountId: 'acct_123456789',
          onboardingUrl: 'https://connect.stripe.com/setup/e/acct_123456789',
        });
      }
      return jsonResponse({});
    });
    // @ts-expect-error – install stub on test global
    globalThis.fetch = fetchSpy;

    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Set Up Payout Account' }));

    await waitFor(() => {
      const link = screen.getByRole('link', { name: /Continue Stripe Setup/i });
      expect(link).toHaveAttribute(
        'href',
        'https://connect.stripe.com/setup/e/acct_123456789',
      );
    });

    const onboardCall = fetchSpy.mock.calls.find(
      ([url, init]) => url === '/api/billing/connect/onboard' && init?.method === 'POST',
    );
    expect(onboardCall).toBeDefined();
  });

  it('renders SCORM 1.2 download link for all starter packs and canonical embed iframe snippet', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ endpoints: [] }));
    // @ts-expect-error – install stub on test global
    globalThis.fetch = fetchSpy;

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText(/No webhooks connected yet/i)).toBeInTheDocument();
    });

    const packSelect = screen.getByLabelText(/Starter Pack/i) as HTMLSelectElement;
    expect(packSelect.options.length).toBe(SCENARIO_PACKS.length);
    expect(SCENARIO_PACKS.length).toBe(11);

    const downloadLink = screen.getByRole('link', { name: 'Download SCORM 1.2' });
    expect(downloadLink).toHaveAttribute('href', `/api/scorm/${SCENARIO_PACKS[0].id}`);

    // Switch pack and confirm the download href updates
    const secondPack = SCENARIO_PACKS[1];
    fireEvent.change(packSelect, { target: { value: secondPack.id } });
    expect(downloadLink).toHaveAttribute('href', `/api/scorm/${secondPack.id}`);

    // Verify canonical iframe embed snippet and copy button
    const embedCode = screen.getByLabelText(/Practice Embed Code/i) as HTMLTextAreaElement;
    expect(embedCode.value).toContain('<iframe');
    expect(embedCode.value).toContain('https://xpelevator.com/embed/surprise-invoice');
    expect(embedCode.value).not.toContain('workers.dev');

    expect(screen.getByRole('button', { name: 'Copy Embed Code' })).toBeInTheDocument();
  });
});
