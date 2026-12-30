/**
 * SCORM 1.2 launcher export helpers — generates a standards-compliant
 * `imsmanifest.xml` and thin `index.html` SCO launcher for any public scenario
 * pack. Pure and Worker-safe (no DB, no Node built-ins, zero "AI" copy).
 */

import type { PublicScenarioPack } from '@/lib/scenario-packs';

export type ScormPackMetadata = Pick<
  PublicScenarioPack,
  'id' | 'name' | 'description' | 'vertical' | 'role'
>;

/**
 * Escape all five XML/HTML special characters so user/pack strings can never
 * inject markup or break XML structure.
 */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toXmlIdentifier(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '-');
  return cleaned.length > 0 ? cleaned : 'pack';
}

function normalizeBaseUrl(launchBaseUrl: string): string {
  return launchBaseUrl.replace(/\/+$/, '');
}

/**
 * Build a valid SCORM 1.2 `imsmanifest.xml` referencing `index.html` as the
 * launchable SCO resource.
 */
export function buildScorm12ManifestXml(
  pack: ScormPackMetadata,
  launchBaseUrl: string,
): string {
  const slug = toXmlIdentifier(pack.id);
  const title = escapeXml(pack.name);
  const description = escapeXml(pack.description);
  const launchUrl = escapeXml(
    `${normalizeBaseUrl(launchBaseUrl)}/library?pack=${encodeURIComponent(pack.id)}`,
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<manifest identifier="xpelevator-${slug}" version="1.2"`,
    '  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"',
    '  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">',
    '  <metadata>',
    '    <schema>ADL SCORM</schema>',
    '    <schemaversion>1.2</schemaversion>',
    '  </metadata>',
    `  <organizations default="org-${slug}">`,
    `    <organization identifier="org-${slug}">`,
    `      <title>${title}</title>`,
    `      <item identifier="item-${slug}" identifierref="res-${slug}" isvisible="true">`,
    `        <title>${title}</title>`,
    `        <adlcp:datafromlms>${launchUrl}</adlcp:datafromlms>`,
    '      </item>',
    '    </organization>',
    '  </organizations>',
    '  <resources>',
    `    <resource identifier="res-${slug}" type="webcontent" adlcp:scormtype="sco" href="index.html">`,
    '      <file href="index.html" />',
    '    </resource>',
    '  </resources>',
    `  <!-- ${description.replace(/--/g, '- -')} -->`,
    '</manifest>',
  ].join('\n');
}

/**
 * Build a clean SCORM 1.2 SCO `index.html` launcher that completes the
 * `API.LMSInitialize("")` / `LMSCommit("")` handshake and opens the pack on
 * the branded XP Elevator library surface.
 */
export function buildScorm12LauncherHtml(
  pack: ScormPackMetadata,
  launchBaseUrl: string,
): string {
  const launchUrl = `${normalizeBaseUrl(launchBaseUrl)}/library?pack=${encodeURIComponent(pack.id)}`;
  const safeName = escapeXml(pack.name);
  const safeVertical = escapeXml(pack.vertical);
  const safeRole = escapeXml(pack.role);
  const safeDescription = escapeXml(pack.description);
  const safeLaunchUrl = escapeXml(launchUrl);

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `  <title>${safeName} — XP Elevator Training</title>`,
    '  <style>',
    '    body { font-family: system-ui, -apple-system, sans-serif; max-width: 640px; margin: 48px auto; padding: 0 20px; color: #111827; line-height: 1.5; }',
    '    .meta { color: #4b5563; font-size: 0.9rem; margin-bottom: 12px; }',
    '    .btn { display: inline-block; margin-top: 20px; padding: 12px 20px; background: #111827; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600; }',
    '  </style>',
    '</head>',
    '<body>',
    `  <div class="meta">${safeVertical} &middot; ${safeRole}</div>`,
    `  <h1>${safeName}</h1>`,
    `  <p>${safeDescription}</p>`,
    `  <a class="btn" href="${safeLaunchUrl}" target="_blank" rel="noopener noreferrer">Launch Practice Pack</a>`,
    '  <script>',
    '    (function () {',
    '      function findApi(win) {',
    '        var attempts = 0;',
    '        while (win && attempts < 10) {',
    '          if (win.API) return win.API;',
    '          if (win.parent === win) break;',
    '          win = win.parent;',
    '          attempts += 1;',
    '        }',
    '        return null;',
    '      }',
    '      var api = findApi(window) || (window.opener ? findApi(window.opener) : null);',
    '      if (api && typeof api.LMSInitialize === "function") {',
    '        api.LMSInitialize("");',
    '        if (typeof api.LMSSetValue === "function") {',
    '          api.LMSSetValue("cmi.core.lesson_status", "incomplete");',
    '        }',
    '        if (typeof api.LMSCommit === "function") {',
    '          api.LMSCommit("");',
    '        }',
    '        window.addEventListener("beforeunload", function () {',
    '          if (typeof api.LMSFinish === "function") {',
    '            api.LMSFinish("");',
    '          }',
    '        });',
    '      }',
    '    })();',
    '  </script>',
    '</body>',
    '</html>',
  ].join('\n');
}
