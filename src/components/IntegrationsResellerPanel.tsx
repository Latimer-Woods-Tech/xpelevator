'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui/feedback';
import { SCENARIO_PACKS } from '@/lib/scenario-packs';
import { ALLOWED_WEBHOOK_EVENTS, type WebhookEvent } from '@/lib/outbound-webhooks';

interface WebhookEndpointItem {
  id: string;
  orgId: string;
  url: string;
  secretPreview: string;
  events: string[];
  active: boolean;
  createdAt?: string;
}

interface WebhooksListResponse {
  endpoints?: WebhookEndpointItem[];
  error?: string;
}

interface CreateWebhookResponse {
  endpoint?: WebhookEndpointItem;
  signingSecret?: string;
  error?: string;
}

interface ConnectOnboardResponse {
  accountId?: string;
  onboardingUrl?: string;
  error?: string;
}

const CANONICAL_EMBED_SNIPPET =
  '<iframe src="https://xpelevator.com/embed/surprise-invoice" width="100%" height="640" style="border:0;border-radius:12px;" allow="microphone" title="XPElevator Practice Session"></iframe>';

export function IntegrationsResellerPanel() {
  const toast = useToast();

  // Section A: Reseller Payouts (Stripe Connect)
  const [onboarding, setOnboarding] = useState(false);
  const [connectAccountId, setConnectAccountId] = useState<string | null>(null);
  const [onboardingUrl, setOnboardingUrl] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Section B: Outbound Webhooks
  const [endpoints, setEndpoints] = useState<WebhookEndpointItem[]>([]);
  const [loadingWebhooks, setLoadingWebhooks] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEvent[]>([
    ...ALLOWED_WEBHOOK_EVENTS,
  ]);
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [newSigningSecret, setNewSigningSecret] = useState<string | null>(null);

  // Section C: LMS Export (SCORM 1.2) & Practice Embed
  const [selectedPackId, setSelectedPackId] = useState<string>(
    SCENARIO_PACKS[0]?.id ?? 'saas-support-essentials',
  );

  useEffect(() => {
    let cancelled = false;

    async function loadWebhooks() {
      setLoadingWebhooks(true);
      try {
        const res = await fetch('/api/webhooks');
        const data = (await res.json().catch(() => ({}))) as WebhooksListResponse;
        if (!cancelled && res.ok && Array.isArray(data.endpoints)) {
          setEndpoints(data.endpoints);
        }
      } catch {
        // Keep empty list when webhooks cannot be loaded on mount
      } finally {
        if (!cancelled) {
          setLoadingWebhooks(false);
        }
      }
    }

    void loadWebhooks();
    return () => {
      cancelled = true;
    };
  }, []);

  const copyText = async (value: string, successMessage: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        toast.success(successMessage);
        return;
      }
      toast.error('Clipboard copy is not available in this browser.');
    } catch {
      toast.error('Could not copy to clipboard.');
    }
  };

  const startStripeOnboarding = async () => {
    setOnboarding(true);
    setConnectError(null);
    try {
      const res = await fetch('/api/billing/connect/onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as ConnectOnboardResponse;
      if (!res.ok || !data.onboardingUrl) {
        const message = data.error || 'Could not start payout account setup.';
        setConnectError(message);
        toast.error(message);
        return;
      }
      setConnectAccountId(data.accountId ?? null);
      setOnboardingUrl(data.onboardingUrl);
      toast.success('Stripe payout setup link is ready.');
    } catch {
      const message = 'Network error while starting payout setup.';
      setConnectError(message);
      toast.error(message);
    } finally {
      setOnboarding(false);
    }
  };

  const toggleEvent = (eventName: WebhookEvent) => {
    setSelectedEvents((prev) =>
      prev.includes(eventName)
        ? prev.filter((item) => item !== eventName)
        : [...prev, eventName],
    );
  };

  const addWebhook = async () => {
    const trimmedUrl = webhookUrl.trim();
    if (!trimmedUrl) {
      toast.error('Enter an HTTPS webhook URL first.');
      return;
    }
    if (selectedEvents.length === 0) {
      toast.error('Pick at least one event to send.');
      return;
    }

    setAddingWebhook(true);
    try {
      const res = await fetch('/api/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmedUrl,
          events: selectedEvents,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as CreateWebhookResponse;
      if (!res.ok || !data.endpoint) {
        toast.error(data.error || 'Could not add webhook.');
        return;
      }
      setEndpoints((prev) => [data.endpoint!, ...prev]);
      setNewSigningSecret(data.signingSecret ?? null);
      setWebhookUrl('');
      toast.success('Webhook added. Copy your signing secret below.');
    } catch {
      toast.error('Network error while adding webhook.');
    } finally {
      setAddingWebhook(false);
    }
  };

  const removeWebhook = async (id: string) => {
    setRemovingId(id);
    try {
      const res = await fetch(`/api/webhooks?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error || 'Could not remove webhook.');
        return;
      }
      setEndpoints((prev) => prev.filter((item) => item.id !== id));
      toast.success('Webhook removed.');
    } catch {
      toast.error('Network error while removing webhook.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-6 mb-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white text-base">
            Operator Integrations &amp; Reseller Console
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Set up reseller payouts, send signed event webhooks, export SCORM packages, and embed live practice on your site.
          </p>
        </div>
        <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-blue-950/70 text-blue-300 border border-blue-800/60">
          Partner Tools
        </span>
      </div>

      {/* Section A: Reseller Payouts (Stripe Connect) */}
      <section className="border-t border-slate-700/80 pt-5 space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-white">
            Reseller Payouts (Stripe Connect)
          </h4>
          <p className="text-xs text-slate-400 mt-0.5">
            Connect your Stripe account so client seat purchases pay out straight to you.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={startStripeOnboarding}
            disabled={onboarding}
            className="bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors"
          >
            {onboarding ? 'Preparing Setup...' : 'Set Up Payout Account'}
          </button>

          {onboardingUrl && (
            <div className="flex flex-wrap items-center gap-2 text-xs bg-emerald-950/60 border border-emerald-700/50 text-emerald-200 px-3 py-2 rounded-lg">
              <span>
                Payout setup ready{connectAccountId ? ` (${connectAccountId})` : ''}.
              </span>
              <a
                href={onboardingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline text-emerald-300 hover:text-emerald-200"
              >
                Continue Stripe Setup
              </a>
            </div>
          )}

          {connectError && (
            <span className="text-xs text-red-300">{connectError}</span>
          )}
        </div>
      </section>

      {/* Section B: Outbound Webhooks */}
      <section className="border-t border-slate-700/80 pt-5 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-white">Outbound Webhooks</h4>
          <p className="text-xs text-slate-400 mt-0.5">
            Send real-time updates to your own server whenever a practice session is scored, an audition finishes, or a certificate is earned.
          </p>
        </div>

        {newSigningSecret && (
          <div className="bg-amber-950/50 border border-amber-700/60 rounded-lg p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-amber-200">
                One-Time Signing Secret — copy and save it now. It will not be shown again.
              </span>
              <button
                type="button"
                onClick={() =>
                  void copyText(newSigningSecret, 'Signing secret copied.')
                }
                className="text-xs bg-amber-700 hover:bg-amber-600 text-white px-3 py-1 rounded-md font-medium transition-colors"
              >
                Copy Secret
              </button>
            </div>
            <code className="block text-xs font-mono text-amber-100 bg-slate-900/80 border border-slate-700 rounded px-3 py-2 break-all">
              {newSigningSecret}
            </code>
          </div>
        )}

        <div className="bg-slate-900/50 border border-slate-700 rounded-lg p-4 space-y-3">
          <div>
            <label
              htmlFor="webhook-endpoint-url"
              className="block text-xs text-slate-300 mb-1"
            >
              Webhook URL (HTTPS)
            </label>
            <input
              id="webhook-endpoint-url"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.yourcompany.com/xpelevator"
              className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-300 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {ALLOWED_WEBHOOK_EVENTS.map((eventName) => (
              <label
                key={eventName}
                className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedEvents.includes(eventName)}
                  onChange={() => toggleEvent(eventName)}
                  className="rounded border-slate-500"
                />
                <span>{eventName}</span>
              </label>
            ))}
          </div>

          <div>
            <button
              type="button"
              onClick={addWebhook}
              disabled={addingWebhook}
              className="bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors"
            >
              {addingWebhook ? 'Adding...' : 'Add Webhook'}
            </button>
          </div>
        </div>

        {loadingWebhooks ? (
          <p className="text-xs text-slate-400">Loading webhooks...</p>
        ) : endpoints.length === 0 ? (
          <p className="text-xs text-slate-400">No webhooks connected yet.</p>
        ) : (
          <div className="space-y-2">
            {endpoints.map((ep) => (
              <div
                key={ep.id}
                className="bg-slate-900/60 border border-slate-700 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-sm text-white font-medium break-all">
                    {ep.url}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-400">
                      {ep.secretPreview}
                    </span>
                    {ep.events.map((ev) => (
                      <span
                        key={ev}
                        className="text-xs px-2 py-0.5 rounded bg-slate-800 border border-slate-600 text-slate-300"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => removeWebhook(ep.id)}
                  disabled={removingId === ep.id}
                  className="text-xs text-red-400 hover:text-red-300 disabled:text-slate-500 border border-red-900/70 hover:border-red-700 px-3 py-1.5 rounded-lg transition-colors shrink-0"
                >
                  {removingId === ep.id ? 'Removing...' : 'Remove'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section C: LMS Export (SCORM 1.2) & Practice Embed */}
      <section className="border-t border-slate-700/80 pt-5 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-white">
            LMS Export (SCORM 1.2) &amp; Practice Embed
          </h4>
          <p className="text-xs text-slate-400 mt-0.5">
            Download any starter pack for your learning system, or drop a live practice box onto your own webpage.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-900/50 border border-slate-700 rounded-lg p-4 space-y-3">
            <div>
              <label
                htmlFor="scorm-pack-select"
                className="block text-xs text-slate-300 mb-1"
              >
                Starter Pack (SCORM 1.2)
              </label>
              <select
                id="scorm-pack-select"
                value={selectedPackId}
                onChange={(e) => setSelectedPackId(e.target.value)}
                className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
              >
                {SCENARIO_PACKS.map((pack) => (
                  <option key={pack.id} value={pack.id}>
                    {pack.name} — {pack.vertical}
                  </option>
                ))}
              </select>
            </div>
            <a
              href={`/api/scorm/${selectedPackId}`}
              download={`${selectedPackId}-scorm-1.2.json`}
              className="inline-block bg-emerald-600 hover:bg-emerald-500 px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors"
            >
              Download SCORM 1.2
            </a>
          </div>

          <div className="bg-slate-900/50 border border-slate-700 rounded-lg p-4 space-y-3">
            <div>
              <label
                htmlFor="practice-embed-code"
                className="block text-xs text-slate-300 mb-1"
              >
                Practice Embed Code
              </label>
              <textarea
                id="practice-embed-code"
                readOnly
                rows={3}
                value={CANONICAL_EMBED_SNIPPET}
                className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 resize-none"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                void copyText(CANONICAL_EMBED_SNIPPET, 'Embed code copied.')
              }
              className="bg-slate-700 hover:bg-slate-600 border border-slate-500 px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors"
            >
              Copy Embed Code
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
