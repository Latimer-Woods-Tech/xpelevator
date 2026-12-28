import { describe, it, expect } from 'vitest';
import {
  escapeXml,
  buildScorm12ManifestXml,
  buildScorm12LauncherHtml,
} from '@/lib/scorm';
import { getPublicPackCatalog } from '@/lib/scenario-packs';

const SAMPLE_PACK = {
  id: 'healthcare-front-desk',
  vertical: 'Healthcare & Dental Front Desk',
  name: 'Healthcare & Dental <Front Desk> & "Triage"',
  description: "Practice calm patient scheduling & intake without 'scripted' jargon.",
  role: 'Patient Care Coordinator',
};

describe('scorm — XML escaping and SCORM 1.2 exports', () => {
  it('escapes all five XML special characters cleanly', () => {
    expect(escapeXml(`<script>alert("x" & 'y')</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &apos;y&apos;)&lt;/script&gt;',
    );
  });

  it('builds a valid SCORM 1.2 imsmanifest.xml referencing index.html with zero XML injection', () => {
    const xml = buildScorm12ManifestXml(SAMPLE_PACK, 'https://xpelevator.com');
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<schema>ADL SCORM</schema>');
    expect(xml).toContain('<schemaversion>1.2</schemaversion>');
    expect(xml).toContain('href="index.html"');
    expect(xml).toContain('adlcp:scormtype="sco"');
    expect(xml).toContain('&lt;Front Desk&gt; &amp; &quot;Triage&quot;');
    expect(xml).not.toContain('<Front Desk>');
    expect(xml).not.toMatch(/\bAI\b/);
    expect(xml).not.toContain('workers.dev');
  });

  it('builds a clean SCORM 1.2 launcher HTML with LMSInitialize/LMSCommit handshake and zero "AI" copy', () => {
    const html = buildScorm12LauncherHtml(SAMPLE_PACK, 'https://xpelevator.com/');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('https://xpelevator.com/library?pack=healthcare-front-desk');
    expect(html).toContain('LMSInitialize("")');
    expect(html).toContain('LMSCommit("")');
    expect(html).toContain('&lt;Front Desk&gt; &amp; &quot;Triage&quot;');
    expect(html).not.toContain('<Front Desk>');
    expect(html).not.toMatch(/\bAI\b/);
    expect(html).not.toContain('workers.dev');
  });

  it('produces clean manifest and launcher output for every public catalog pack', () => {
    const catalog = getPublicPackCatalog();
    for (const pack of catalog.packs) {
      const xml = buildScorm12ManifestXml(pack, 'https://xpelevator.com');
      const html = buildScorm12LauncherHtml(pack, 'https://xpelevator.com');
      expect(xml).toContain('<schemaversion>1.2</schemaversion>');
      expect(xml).not.toMatch(/\bAI\b/);
      expect(html).toContain(`https://xpelevator.com/library?pack=${encodeURIComponent(pack.id)}`);
      expect(html).not.toMatch(/\bAI\b/);
    }
  });
});
