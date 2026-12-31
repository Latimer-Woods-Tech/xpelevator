'use client';

import { useEffect, useState } from 'react';
import type { JobTitle } from '@/types';
import type { PiiRedactionCounts } from '@/lib/pii-redact';
import type {
  CompiledScenarioDraft,
  ScenarioDifficulty,
  ScenarioModality,
} from '@/lib/scenario-compiler';
import { useToast } from '@/components/ui/feedback';

interface ScenarioCompilerCardProps {
  jobs: JobTitle[];
  selectedJobId?: string;
  onSaved: () => void;
}

interface GenerateResponse {
  draft: CompiledScenarioDraft;
  piiRedacted: {
    total: number;
    counts: PiiRedactionCounts;
  };
  usedFallback: boolean;
  error?: string;
}

export function ScenarioCompilerCard({
  jobs,
  selectedJobId,
  onSaved,
}: ScenarioCompilerCardProps) {
  const toast = useToast();
  const [sourceText, setSourceText] = useState('');
  const [vertical, setVertical] = useState('');
  const [modality, setModality] = useState<ScenarioModality>('CHAT');
  const [difficulty, setDifficulty] = useState<ScenarioDifficulty>('medium');
  const [jobTitleId, setJobTitleId] = useState(selectedJobId || '');

  const [compiling, setCompiling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<CompiledScenarioDraft | null>(null);
  const [piiSummary, setPiiSummary] = useState<{
    total: number;
    counts: PiiRedactionCounts;
  } | null>(null);

  useEffect(() => {
    if (selectedJobId) {
      setJobTitleId(selectedJobId);
    } else if (!jobTitleId && jobs.length > 0) {
      setJobTitleId(jobs[0].id);
    }
  }, [selectedJobId, jobs, jobTitleId]);

  const compileDraft = async () => {
    const trimmed = sourceText.trim();
    if (trimmed.length < 20) {
      toast.error('Paste at least 20 characters from a playbook or transcript first.');
      return;
    }

    setCompiling(true);
    try {
      const res = await fetch('/api/scenarios/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceText: trimmed,
          vertical: vertical.trim() || undefined,
          modality,
          difficulty,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<GenerateResponse>;
      if (!res.ok || !data.draft) {
        toast.error(data.error || 'Could not compile scenario draft.');
        return;
      }
      setDraft(data.draft);
      setPiiSummary(data.piiRedacted ?? null);
      toast.success('Scenario draft ready to review.');
    } catch {
      toast.error('Network error while compiling scenario draft.');
    } finally {
      setCompiling(false);
    }
  };

  const saveDraft = async () => {
    if (!draft) return;
    if (!jobTitleId) {
      toast.error('Choose a job title before saving this scenario.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobTitleId,
          name: draft.name.trim(),
          description: draft.description.trim(),
          type: draft.type,
          script: {
            customerPersona: draft.script.persona.trim(),
            customerObjective: draft.script.objective.trim(),
            difficulty: draft.difficulty,
            hints: draft.script.hints.map((h) => h.trim()).filter(Boolean),
            ...(draft.openingLine.trim()
              ? { openingLine: draft.openingLine.trim() }
              : {}),
            learningObjective: draft.learningObjective.trim(),
            criteria: draft.criteria,
          },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(`Save failed: ${body.error || res.statusText}`);
        return;
      }
      toast.success('Scenario saved to your library.');
      setDraft(null);
      setPiiSummary(null);
      setSourceText('');
      onSaved();
    } catch {
      toast.error('Network error while saving scenario.');
    } finally {
      setSaving(false);
    }
  };

  const updateCriterion = (
    idx: number,
    field: 'name' | 'description' | 'weight',
    value: string | number
  ) => {
    if (!draft) return;
    setDraft({
      ...draft,
      criteria: draft.criteria.map((c, i) =>
        i === idx ? { ...c, [field]: value } : c
      ),
    });
  };

  const updateHint = (idx: number, value: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      script: {
        ...draft.script,
        hints: draft.script.hints.map((h, i) => (i === idx ? value : h)),
      },
    });
  };

  const addHint = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      script: {
        ...draft.script,
        hints: [...draft.script.hints, ''],
      },
    });
  };

  const removeHint = (idx: number) => {
    if (!draft) return;
    setDraft({
      ...draft,
      script: {
        ...draft.script,
        hints: draft.script.hints.filter((_, i) => i !== idx),
      },
    });
  };

  const criteriaWeightTotal = draft
    ? draft.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0)
    : 0;

  return (
    <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-6 mb-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="font-semibold text-white text-base">
            Compile Scenario from Playbook or Transcript
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Turn an existing support guide, sales objection sheet, or call transcript into an editable practice scenario in seconds.
          </p>
        </div>
        <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-800/60">
          Automatic Privacy Scrubbing
        </span>
      </div>

      <div className="space-y-4">
        <div>
          <label
            htmlFor="scenario-compiler-source"
            className="block text-xs text-slate-300 mb-1.5"
          >
            Source Playbook or Transcript
          </label>
          <textarea
            id="scenario-compiler-source"
            rows={5}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="Paste a playbook, objection guide, or call transcript — personal details are automatically scrubbed before compiling"
            className="w-full bg-slate-900/70 border border-slate-600 rounded-lg px-4 py-3 text-sm text-white placeholder-slate-300 focus:outline-none focus:border-blue-500"
          />
          <div className="flex justify-between text-xs text-slate-400 mt-1">
            <span>Emails, phone numbers, SSNs, card numbers, and street addresses are scrubbed automatically.</span>
            <span>{sourceText.trim().length} / 20,000</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="scenario-compiler-modality"
              className="block text-xs text-slate-400 mb-1"
            >
              Practice Format
            </label>
            <select
              id="scenario-compiler-modality"
              value={modality}
              onChange={(e) => setModality(e.target.value as ScenarioModality)}
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="CHAT">Chat (typed conversation)</option>
              <option value="VOICE">Voice (browser microphone)</option>
              <option value="PHONE">Phone (real phone call)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="scenario-compiler-difficulty"
              className="block text-xs text-slate-400 mb-1"
            >
              Difficulty
            </label>
            <select
              id="scenario-compiler-difficulty"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as ScenarioDifficulty)}
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="easy">Easy (cooperative)</option>
              <option value="medium">Medium (mildly frustrated)</option>
              <option value="hard">Hard (pushback & escalation)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="scenario-compiler-vertical"
              className="block text-xs text-slate-400 mb-1"
            >
              Team / Industry (optional)
            </label>
            <input
              id="scenario-compiler-vertical"
              value={vertical}
              onChange={(e) => setVertical(e.target.value)}
              placeholder="e.g. SaaS Support, Clinic Intake"
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-300"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={compileDraft}
            disabled={compiling || sourceText.trim().length < 20}
            className="bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed px-5 py-2 rounded-lg text-sm font-medium text-white transition-colors"
          >
            {compiling ? 'Compiling Draft...' : 'Compile Scenario Draft'}
          </button>

          {piiSummary && (
            <span className="text-xs px-3 py-1.5 rounded-lg bg-emerald-950/60 border border-emerald-700/50 text-emerald-300">
              {piiSummary.total > 0
                ? `Privacy check: ${piiSummary.total} personal detail${piiSummary.total === 1 ? '' : 's'} scrubbed before compiling`
                : 'Privacy check: No personal details found'}
            </span>
          )}
        </div>
      </div>

      {draft && (
        <div className="mt-6 pt-6 border-t border-slate-700 space-y-5">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-blue-200">
              Review & Edit Draft Before Saving
            </h4>
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setPiiSummary(null);
              }}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Discard Draft
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Scenario Title
              </label>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Job Title <span className="text-red-400">*</span>
              </label>
              <select
                value={jobTitleId}
                onChange={(e) => setJobTitleId(e.target.value)}
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="">— Select Job Title —</option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">
                Short Summary
              </label>
              <input
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">
                Learning Objective
              </label>
              <input
                value={draft.learningObjective}
                onChange={(e) =>
                  setDraft({ ...draft, learningObjective: e.target.value })
                }
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs text-slate-400 mb-1">
                Customer Opening Line
              </label>
              <textarea
                rows={2}
                value={draft.openingLine}
                onChange={(e) =>
                  setDraft({ ...draft, openingLine: e.target.value })
                }
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white resize-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Customer Persona
              </label>
              <textarea
                rows={2}
                value={draft.script.persona}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    script: { ...draft.script, persona: e.target.value },
                  })
                }
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white resize-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Customer Goal
              </label>
              <textarea
                rows={2}
                value={draft.script.objective}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    script: { ...draft.script, objective: e.target.value },
                  })
                }
                className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white resize-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs text-slate-400">
                Scoring Criteria (Weights total: {criteriaWeightTotal}%)
              </label>
            </div>
            <div className="space-y-2">
              {draft.criteria.map((criterion, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 bg-slate-900/50 border border-slate-700 rounded-lg p-3"
                >
                  <input
                    value={criterion.name}
                    onChange={(e) => updateCriterion(idx, 'name', e.target.value)}
                    placeholder="Criterion name"
                    className="md:col-span-3 bg-slate-700 border border-slate-600 rounded px-2.5 py-1.5 text-sm text-white placeholder-slate-300"
                  />
                  <input
                    value={criterion.description}
                    onChange={(e) =>
                      updateCriterion(idx, 'description', e.target.value)
                    }
                    placeholder="What good looks like"
                    className="md:col-span-7 bg-slate-700 border border-slate-600 rounded px-2.5 py-1.5 text-sm text-white placeholder-slate-300"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={criterion.weight}
                    onChange={(e) =>
                      updateCriterion(idx, 'weight', Number(e.target.value))
                    }
                    className="md:col-span-2 bg-slate-700 border border-slate-600 rounded px-2.5 py-1.5 text-sm text-white text-right"
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-2">
              Hidden Background Hints (trainees never see these)
            </label>
            <div className="space-y-2 mb-2">
              {draft.script.hints.map((hint, idx) => (
                <div key={idx} className="flex gap-2">
                  <input
                    value={hint}
                    onChange={(e) => updateHint(idx, e.target.value)}
                    className="flex-1 bg-slate-700 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white"
                  />
                  <button
                    type="button"
                    onClick={() => removeHint(idx)}
                    aria-label={`Remove hint ${idx + 1}`}
                    className="text-red-400 hover:text-red-300 px-2 text-sm"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addHint}
              className="text-xs text-blue-400 hover:text-blue-300 border border-blue-800 hover:border-blue-600 px-3 py-1 rounded-lg"
            >
              + Add Hint
            </button>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={saveDraft}
              disabled={saving || !draft.name.trim() || !jobTitleId}
              className="bg-green-600 hover:bg-green-500 disabled:bg-slate-600 disabled:cursor-not-allowed px-6 py-2 rounded-lg text-sm font-medium text-white transition-colors"
            >
              {saving ? 'Saving...' : 'Save to Scenarios'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
