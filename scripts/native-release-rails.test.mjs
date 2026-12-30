import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

/**
 * Pure-JS indentation-aware YAML section extractor (zero external dependencies).
 * Splits a workflow into top-level blocks (`on`, `permissions`, `concurrency`, `jobs`, etc.)
 * and extracts job sub-blocks under `jobs:`.
 */
export function parseWorkflowSections(yamlText) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const topBlocks = {};
  let currentTop = null;

  for (const line of lines) {
    if (/^\s*(#.*)?$/.test(line)) {
      if (currentTop) topBlocks[currentTop].push(line);
      continue;
    }
    const topMatch = line.match(/^([A-Za-z0-9_-]+):(.*)$/);
    if (topMatch) {
      currentTop = topMatch[1];
      topBlocks[currentTop] = [line];
    } else if (currentTop) {
      topBlocks[currentTop].push(line);
    }
  }

  const jobs = {};
  if (topBlocks.jobs) {
    let currentJob = null;
    for (const line of topBlocks.jobs.slice(1)) {
      if (/^\s*(#.*)?$/.test(line)) {
        if (currentJob) jobs[currentJob].push(line);
        continue;
      }
      const jobMatch = line.match(/^  ([A-Za-z0-9_-]+):(.*)$/);
      if (jobMatch) {
        currentJob = jobMatch[1];
        jobs[currentJob] = [line];
      } else if (currentJob) {
        jobs[currentJob].push(line);
      }
    }
  }

  const join = (arr) => (arr ? arr.join('\n') : '');
  const joinedTop = Object.fromEntries(
    Object.entries(topBlocks).map(([k, v]) => [k, join(v)]),
  );
  const joinedJobs = Object.fromEntries(
    Object.entries(jobs).map(([k, v]) => [k, join(v)]),
  );

  return { top: joinedTop, jobs: joinedJobs };
}

/**
 * Extracts all `run:` script bodies (inline or multiline block scalars) from YAML text.
 */
export function extractRunBlocks(yamlText) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!match) continue;
    const baseIndent = match[1].length + (line.trimStart().startsWith('-') ? 2 : 0);
    const tail = match[2].trim();
    if (tail === '|' || tail === '|-' || tail === '|+' || tail === '>' || tail === '>-') {
      const body = [];
      for (let j = i + 1; j < lines.length; j++) {
        const sub = lines[j];
        if (/^\s*$/.test(sub)) {
          body.push('');
          continue;
        }
        const subIndent = sub.match(/^(\s*)/)[1].length;
        if (subIndent <= baseIndent) break;
        body.push(sub);
        i = j;
      }
      blocks.push(body.join('\n'));
    } else {
      blocks.push(tail);
    }
  }
  return blocks;
}

function assertAllActionsShaPinned(yamlText, label) {
  const usesMatches = [...yamlText.matchAll(/uses:\s*([^\s#]+)/g)];
  assert.ok(usesMatches.length > 0, `${label}: expected at least one uses: step`);
  for (const [, ref] of usesMatches) {
    assert.match(
      ref,
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/,
      `${label}: action must be pinned to a 40-hex commit SHA (got: ${ref})`,
    );
  }
}

function assertNoCapacitorOrLegacyWrappers(text, label) {
  assert.equal(
    /capacitor|npx\s+cap\b/i.test(text),
    false,
    `${label}: must not reference capacitor or npx cap`,
  );
}

function assertNoExpressionInRunBlocks(yamlText, label) {
  const runBlocks = extractRunBlocks(yamlText);
  assert.ok(runBlocks.length > 0, `${label}: expected run: blocks`);
  for (const block of runBlocks) {
    assert.equal(
      block.includes('${{'),
      false,
      `${label}: run: block must not contain \${{ expression interpolation:\n${block}`,
    );
  }
}

function assertCheckoutHasPersistCredentialsFalse(jobText, label) {
  const checkouts = [...jobText.matchAll(/uses:\s*actions\/checkout@[^\n]+[\s\S]*?(?=\n\s*-\s|\n\s{2}[a-z]|$)/g)];
  assert.ok(checkouts.length > 0, `${label}: expected actions/checkout`);
  for (const [block] of checkouts) {
    assert.match(
      block,
      /persist-credentials:\s*false/,
      `${label}: actions/checkout must set persist-credentials: false`,
    );
  }
}

function assertDispatchOnly(onBlock, label) {
  assert.ok(onBlock, `${label}: missing on: block`);
  assert.match(onBlock, /^\s+workflow_dispatch:/m, `${label}: must declare workflow_dispatch trigger`);
  assert.equal(
    /^\s+(push|pull_request|pull_request_target|schedule|workflow_call|workflow_run|release):/m.test(onBlock),
    false,
    `${label}: must be workflow_dispatch-only (found extra trigger in on: block)`,
  );
}

function assertMainRefAndExpectedShaGuard(jobText, label) {
  assert.match(jobText, /GITHUB_REF/, `${label}: missing GITHUB_REF shell guard`);
  assert.match(jobText, /refs\/heads\/main/, `${label}: missing refs/heads/main guard`);
  assert.match(jobText, /EXPECTED_SHA:\s*\$\{\{\s*inputs\.expected_sha\s*\}\}/, `${label}: EXPECTED_SHA must come from inputs.expected_sha via env:`);
  assert.match(jobText, /\^\[0-9a-f\]\{40\}\$/, `${label}: missing 40-hex expected_sha regex check`);
  assert.match(jobText, /GITHUB_SHA/, `${label}: missing GITHUB_SHA comparison against EXPECTED_SHA`);
}

export function validateIosReleaseWorkflow(yamlText) {
  const { top, jobs } = parseWorkflowSections(yamlText);

  assertDispatchOnly(top.on, 'ios-release.yml');
  assert.match(top.on, /\bmode:/, 'ios-release.yml: missing mode input');
  assert.match(top.on, /default:\s*['"]?unsigned['"]?/, 'ios-release.yml: mode default must be unsigned');
  assert.match(top.on, /\bskip_upload:/, 'ios-release.yml: missing skip_upload input');
  assert.match(top.on, /default:\s*true/, 'ios-release.yml: skip_upload default must be true');
  assert.match(top.on, /\bexpected_sha:/, 'ios-release.yml: missing expected_sha input');

  assert.ok(top.concurrency, 'ios-release.yml: missing concurrency block');
  assert.match(top.concurrency, /inputs\.mode/, 'ios-release.yml: concurrency group must include inputs.mode');
  assert.match(
    top.concurrency,
    /cancel-in-progress:\s*\$\{\{\s*inputs\.mode\s*!=\s*'signed'\s*\}\}/,
    'ios-release.yml: cancel-in-progress must be inputs.mode != signed',
  );

  assert.ok(top.permissions, 'ios-release.yml: missing top-level permissions');
  assert.match(top.permissions, /contents:\s*read/, 'ios-release.yml: top-level permissions must grant contents: read');
  assert.equal(/id-token/i.test(top.permissions), false, 'ios-release.yml: top-level permissions must not grant id-token');

  assert.deepEqual(Object.keys(jobs), ['unsigned', 'archive', 'signed'], 'ios-release.yml: must have exact 3-job architecture [unsigned, archive, signed]');
  assertAllActionsShaPinned(yamlText, 'ios-release.yml');
  assertNoCapacitorOrLegacyWrappers(yamlText, 'ios-release.yml');
  assertNoExpressionInRunBlocks(yamlText, 'ios-release.yml');

  // unsigned & archive invariants
  for (const jobName of ['unsigned', 'archive']) {
    const job = jobs[jobName];
    assert.match(job, /contents:\s*read/, `${jobName}: must declare contents: read`);
    assert.equal(/id-token/i.test(job), false, `${jobName}: must have zero id-token permissions`);
    assert.equal(/secrets\.|secrets\[/i.test(job), false, `${jobName}: must not reference secrets.* or secrets[*]`);
    assert.equal(/google-github-actions\/auth/.test(job), false, `${jobName}: must not use google-github-actions/auth`);
    assert.match(job, /# hosted-runner-justified:[^\n]*\n\s*runs-on:\s*macos-15/, `${jobName}: macos-15 must carry # hosted-runner-justified comment`);
    assertCheckoutHasPersistCredentialsFalse(job, jobName);
  }

  // archive-specific invariants
  const archive = jobs.archive;
  assert.match(
    archive,
    /if:\s*inputs\.mode\s*==\s*'signed'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'/,
    'archive: must gate on inputs.mode == signed && github.ref == refs/heads/main',
  );
  assertMainRefAndExpectedShaGuard(archive, 'archive');
  assert.match(archive, /xcodebuild\s+archive/, 'archive: must run xcodebuild archive');
  assert.match(archive, /CODE_SIGNING_ALLOWED=NO/, 'archive: must archive unsigned (CODE_SIGNING_ALLOWED=NO)');

  // signed-specific invariants
  const signed = jobs.signed;
  assert.match(signed, /needs:\s*archive/, 'signed: must depend on archive');
  assert.match(
    signed,
    /if:\s*inputs\.mode\s*==\s*'signed'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'/,
    'signed: must gate on inputs.mode == signed && github.ref == refs/heads/main',
  );
  assert.match(signed, /id-token:\s*write/, 'signed: must grant id-token: write');
  assert.match(signed, /# hosted-runner-justified:[^\n]*\n\s*runs-on:\s*macos-15/, 'signed: macos-15 must carry # hosted-runner-justified comment');
  assert.equal(/actions\/checkout/.test(signed), false, 'signed: must NOT run actions/checkout');
  assert.equal(/\bswift\s+test\b/.test(signed), false, 'signed: must NOT run swift test');
  assert.equal(/\bxcodegen\b/.test(signed), false, 'signed: must NOT run xcodegen');
  assert.equal(/xcodebuild\s+archive\b/.test(signed), false, 'signed: must NOT run xcodebuild archive');
  assert.equal(/secrets\.|secrets\[/i.test(signed), false, 'signed: must have ZERO secrets.* or secrets[*]');
  assert.equal(/credentials_json/i.test(signed), false, 'signed: must have ZERO credentials_json');

  assertMainRefAndExpectedShaGuard(signed, 'signed');
  assert.match(signed, /uses:\s*google-github-actions\/auth@/, 'signed: must authenticate with google-github-actions/auth');
  assert.match(signed, /workload_identity_provider:\s*projects\/\d+\/locations\/global\/workloadIdentityPools\//, 'signed: must specify workload_identity_provider');
  assert.match(signed, /service_account:\s*[^\s]+@[^\s]+\.iam\.gserviceaccount\.com/, 'signed: must specify service_account');
  assert.equal(/secrets\s+versions\s+access\s+latest/.test(signed), false, 'signed: must NOT fetch unpinned latest secret versions');
  assert.match(signed, /gcloud\s+secrets\s+versions\s+access\s+[0-9]+\s+/, 'signed: must fetch pinned numeric GCP SM versions');
  assert.match(signed, /umask\s+077/, 'signed: must set umask 077');
  assert.match(signed, /chmod\s+600\b/, 'signed: must chmod 600 private key');
  assert.match(signed, /trap\s+[^\n]*\bEXIT\b/, 'signed: must install EXIT trap');

  const signedRunLines = extractRunBlocks(signed)
    .join('\n')
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const revokeIdx = signedRunLines.search(/gcloud\s+auth\s+revoke\b/);
  const unsetIdx = signedRunLines.search(/unset\s+[^\n]*GOOGLE_APPLICATION_CREDENTIALS/);
  const exportIdx = signedRunLines.search(/xcodebuild\s+-exportArchive\b/);
  assert.ok(revokeIdx !== -1, 'signed: must revoke GCP auth credentials');
  assert.ok(unsetIdx !== -1, 'signed: must unset GOOGLE_APPLICATION_CREDENTIALS');
  assert.ok(exportIdx !== -1, 'signed: must run xcodebuild -exportArchive');
  assert.ok(revokeIdx < exportIdx && unsetIdx < exportIdx, 'signed: must revoke and unset GCP credentials BEFORE xcodebuild -exportArchive');
  assert.match(signed, /if:\s*always\(\)/, 'signed: must include if: always() cleanup verification step');
}

export function validateAndroidReleaseWorkflow(yamlText) {
  const { top, jobs } = parseWorkflowSections(yamlText);

  assertDispatchOnly(top.on, 'android-release.yml');
  assert.ok(top.permissions, 'android-release.yml: missing top-level permissions');
  assert.match(top.permissions, /contents:\s*read/, 'android-release.yml: top-level permissions must grant contents: read');
  assert.equal(/id-token/i.test(top.permissions), false, 'android-release.yml: top-level permissions must not grant id-token');

  assertAllActionsShaPinned(yamlText, 'android-release.yml');
  assertNoCapacitorOrLegacyWrappers(yamlText, 'android-release.yml');
  assertNoExpressionInRunBlocks(yamlText, 'android-release.yml');

  assert.deepEqual(
    Object.keys(jobs),
    ['build', 'sign'],
    'android-release.yml: must have exact 2-job Zero-OIDC architecture [build, sign]',
  );

  for (const jobName of ['build', 'sign']) {
    const job = jobs[jobName];
    assert.match(job, /if:\s*github\.ref\s*==\s*'refs\/heads\/main'/, `${jobName}: must gate on github.ref == refs/heads/main`);
    assert.equal(/secrets\.|secrets\[/i.test(job), false, `${jobName}: must have ZERO secrets.* or secrets[*]`);
    assert.equal(/credentials_json/i.test(job), false, `${jobName}: must have ZERO credentials_json`);
    assertMainRefAndExpectedShaGuard(job, jobName);
  }

  // build job invariants (Zero-OIDC, unsigned AAB)
  const build = jobs.build;
  assert.match(build, /contents:\s*read/, 'build: must declare contents: read');
  assert.equal(/id-token/i.test(build), false, 'build: must have zero id-token permissions');
  assert.equal(/google-github-actions\/auth/.test(build), false, 'build: must not use google-github-actions/auth');
  assertCheckoutHasPersistCredentialsFalse(build, 'build');
  assert.match(build, /VERSION_NAME:\s*\$\{\{\s*inputs\.version_name\s*\}\}/, 'build: VERSION_NAME must be passed via env:');
  assert.match(build, /\^\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/, 'build: VERSION_NAME must be semver-validated');
  assert.match(build, /ANDROID_UNSIGNED_RELEASE:\s*['"]?true['"]?/, 'build: must explicitly set ANDROID_UNSIGNED_RELEASE=true');
  assert.match(build, /testDebugUnitTest\s+bundleRelease\s+--no-daemon/, 'build: must run gradle testDebugUnitTest bundleRelease --no-daemon');

  // sign job invariants (WIF-isolated, zero checkout, zero gradle)
  const sign = jobs.sign;
  assert.match(sign, /needs:\s*build/, 'sign: must depend on build');
  assert.match(sign, /id-token:\s*write/, 'sign: must grant id-token: write');
  assert.equal(/actions\/checkout/.test(sign), false, 'sign: must NOT run actions/checkout');
  assert.equal(/\bgradle\b/i.test(sign), false, 'sign: must NOT run gradle');
  assert.match(sign, /uses:\s*google-github-actions\/auth@/, 'sign: must authenticate with google-github-actions/auth');
  assert.match(sign, /workload_identity_provider:\s*projects\/\d+\/locations\/global\/workloadIdentityPools\//, 'sign: must specify workload_identity_provider');
  assert.match(sign, /service_account:\s*[^\s]+@[^\s]+\.iam\.gserviceaccount\.com/, 'sign: must specify service_account');
  assert.equal(/secrets\s+versions\s+access\s+latest/.test(sign), false, 'sign: must NOT fetch unpinned latest secret versions');
  assert.match(sign, /gcloud\s+secrets\s+versions\s+access\s+[0-9]+\s+/, 'sign: must fetch pinned numeric GCP SM versions');
  assert.match(sign, /umask\s+077/, 'sign: must set umask 077');
  assert.match(sign, /chmod\s+600\s+"\$KS"|chmod\s+600\s+"\$RUNNER_TEMP\/release\.jks"/, 'sign: must chmod 600 $RUNNER_TEMP/release.jks');
  assert.match(sign, /trap\s+[^\n]*\bEXIT\b/, 'sign: must install EXIT trap');

  const signRunLines = extractRunBlocks(sign)
    .join('\n')
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const revokeIdx = signRunLines.search(/gcloud\s+auth\s+revoke\b/);
  const unsetIdx = signRunLines.search(/unset\s+[^\n]*GOOGLE_APPLICATION_CREDENTIALS/);
  const jarsignerIdx = signRunLines.search(/jarsigner\b/);
  assert.ok(revokeIdx !== -1, 'sign: must revoke GCP auth credentials');
  assert.ok(unsetIdx !== -1, 'sign: must unset GOOGLE_APPLICATION_CREDENTIALS');
  assert.ok(jarsignerIdx !== -1, 'sign: must sign AAB with jarsigner');
  assert.ok(revokeIdx < jarsignerIdx && unsetIdx < jarsignerIdx, 'sign: must revoke and unset GCP credentials BEFORE jarsigner');

  assert.match(sign, /jarsigner[\s\S]*-sigalg\s+SHA256withRSA[\s\S]*-digestalg\s+SHA-256/, 'sign: must sign with SHA256withRSA / SHA-256');
  assert.match(sign, /jarsigner\s+-verify\s+-strict\b/, 'sign: must verify signed AAB with jarsigner -verify -strict');
  assert.match(sign, /if:\s*always\(\)[\s\S]*rm\s+-f[^\n]*\$RUNNER_TEMP\/release\.jks/, 'sign: must clean up $RUNNER_TEMP/release.jks under if: always()');
}

export function validateAndroidBuildGradle(gradleText) {
  assert.match(gradleText, /applicationId\s*=\s*"com\.xpelevator\.app"/, 'build.gradle.kts: must use com.xpelevator.app');
  assert.match(gradleText, /throw\s+GradleException\(/, 'build.gradle.kts: must fail closed with GradleException when release signing is missing');
  assert.equal(
    /signingConfigs\s*\.\s*(getByName\("debug"\)|debug)/.test(gradleText),
    false,
    'build.gradle.kts: must NEVER fall back to debug signing on release',
  );
}

export function validateAppIconPng(buf) {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 33, 'AppIcon.png: file too small to be a valid PNG');
  assert.ok(buf.subarray(0, 8).equals(pngSignature), 'AppIcon.png: invalid PNG signature');

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let sawIhdr = false;
  let sawTrns = false;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    assert.ok(dataEnd + 4 <= buf.length, `AppIcon.png: truncated chunk ${chunkType}`);

    if (chunkType === 'IHDR') {
      assert.equal(length, 13, 'AppIcon.png: IHDR must be 13 bytes');
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      sawIhdr = true;
    } else if (chunkType === 'tRNS') {
      sawTrns = true;
    } else if (chunkType === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  assert.ok(sawIhdr, 'AppIcon.png: missing IHDR chunk');
  assert.equal(width, 1024, `AppIcon.png: width must be 1024 (got ${width})`);
  assert.equal(height, 1024, `AppIcon.png: height must be 1024 (got ${height})`);
  assert.equal(bitDepth, 8, `AppIcon.png: bitDepth must be 8 (got ${bitDepth})`);
  assert.equal(colorType, 2, `AppIcon.png: colorType must be 2 (opaque RGB, got ${colorType})`);
  assert.equal(sawTrns, false, 'AppIcon.png: must not contain tRNS transparency chunk');
}

function makeFakePng({ width = 1024, height = 1024, bitDepth = 8, colorType = 2, includeTrns = false } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  const parts = [sig, chunk('IHDR', ihdr)];
  if (includeTrns) parts.push(chunk('tRNS', Buffer.from([0, 0, 0, 0, 0, 0])));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

const iosWorkflow = readRepoFile('.github/workflows/ios-release.yml');
const androidWorkflow = readRepoFile('.github/workflows/android-release.yml');
const androidGradle = readRepoFile('apps/android/app/build.gradle.kts');
const iosProjectYml = readRepoFile('apps/ios/project.yml');
const appIconBuf = fs.readFileSync(
  path.join(REPO_ROOT, 'apps/ios/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png'),
);

test('live iOS release workflow satisfies Zero-OIDC 3-job contract', () => {
  validateIosReleaseWorkflow(iosWorkflow);
  assert.match(iosProjectYml, /PRODUCT_BUNDLE_IDENTIFIER:\s*com\.xpelevator\.app/);
});

test('live Android release workflow and Gradle config satisfy fail-closed contract', () => {
  validateAndroidReleaseWorkflow(androidWorkflow);
  validateAndroidBuildGradle(androidGradle);
});

test('AppIcon.png is 1024x1024 opaque RGB PNG (colorType 2, no tRNS)', () => {
  validateAppIconPng(appIconBuf);
});

test('mutation: rejects non-dispatch triggers on iOS and Android workflows', () => {
  assert.throws(
    () => validateIosReleaseWorkflow(iosWorkflow.replace('on:\n  workflow_dispatch:', 'on:\n  push:\n    branches: [main]\n  workflow_dispatch:')),
    /workflow_dispatch-only/,
  );
  assert.throws(
    () => validateAndroidReleaseWorkflow(androidWorkflow.replace('on:\n  workflow_dispatch:', 'on:\n  pull_request:\n  workflow_dispatch:')),
    /workflow_dispatch-only/,
  );
});

test('mutation: rejects OIDC (id-token: write) on archive job', () => {
  const mutated = iosWorkflow.replace(
    '  archive:\n    name: Build Unsigned XCArchive (Zero-OIDC)\n    if: inputs.mode == \'signed\' && github.ref == \'refs/heads/main\'\n    permissions:\n      contents: read',
    '  archive:\n    name: Build Unsigned XCArchive (Zero-OIDC)\n    if: inputs.mode == \'signed\' && github.ref == \'refs/heads/main\'\n    permissions:\n      contents: read\n      id-token: write',
  );
  assert.notEqual(mutated, iosWorkflow);
  assert.throws(() => validateIosReleaseWorkflow(mutated), /zero id-token/);
});

test('mutation: rejects OIDC on Android build job and checkout/gradle on Android sign job', () => {
  const buildWithOidc = androidWorkflow.replace(
    '  build:\n    name: Build Unsigned Play AAB (Zero-OIDC)\n    if: github.ref == \'refs/heads/main\'\n    permissions:\n      contents: read',
    '  build:\n    name: Build Unsigned Play AAB (Zero-OIDC)\n    if: github.ref == \'refs/heads/main\'\n    permissions:\n      contents: read\n      id-token: write',
  );
  assert.notEqual(buildWithOidc, androidWorkflow);
  assert.throws(() => validateAndroidReleaseWorkflow(buildWithOidc), /zero id-token/);

  const signWithCheckout = androidWorkflow.replace(
    '      - name: Download unsigned AAB artifact',
    '      - name: Checkout\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n      - name: Download unsigned AAB artifact',
  );
  assert.throws(() => validateAndroidReleaseWorkflow(signWithCheckout), /must NOT run actions\/checkout/);

  const signWithGradle = androidWorkflow.replace(
    '      - name: Download unsigned AAB artifact',
    '      - name: Run gradle\n        run: gradle --version\n      - name: Download unsigned AAB artifact',
  );
  assert.notEqual(signWithGradle, androidWorkflow);
  assert.throws(() => validateAndroidReleaseWorkflow(signWithGradle), /must NOT run gradle/);
});

test('mutation: rejects secrets.* and secrets[*] in signed job', () => {
  const dotMutated = iosWorkflow.replace(
    'SKIP_UPLOAD: ${{ inputs.skip_upload }}',
    'SKIP_UPLOAD: ${{ inputs.skip_upload }}\n          ASC_KEY: ${{ secrets.ASC_KEY_ID }}',
  );
  assert.throws(() => validateIosReleaseWorkflow(dotMutated), /ZERO secrets/);

  const bracketMutated = iosWorkflow.replace(
    'SKIP_UPLOAD: ${{ inputs.skip_upload }}',
    "SKIP_UPLOAD: ${{ inputs.skip_upload }}\n          ASC_KEY: ${{ secrets['ASC_KEY_ID'] }}",
  );
  assert.throws(() => validateIosReleaseWorkflow(bracketMutated), /ZERO secrets/);
});

test('mutation: rejects capacitor or npx cap in iOS or Android workflows', () => {
  assert.throws(
    () => validateIosReleaseWorkflow(`${iosWorkflow}\n      # npx cap sync ios`),
    /capacitor or npx cap/,
  );
  assert.throws(
    () => validateAndroidReleaseWorkflow(`${androidWorkflow}\n      # capacitor`),
    /capacitor or npx cap/,
  );
});

test('mutation: rejects missing expected_sha fence in archive, signed, or android', () => {
  assert.throws(
    () => validateIosReleaseWorkflow(iosWorkflow.replace('[[ "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ ]]', 'true')),
    /expected_sha/,
  );
  const signedNoFence = iosWorkflow.replace(
    /signed:[\s\S]*?EXPECTED_SHA: \$\{\{ inputs\.expected_sha \}\}/,
    (m) => m.replace('EXPECTED_SHA: ${{ inputs.expected_sha }}', 'EXPECTED_SHA: ""'),
  );
  assert.throws(() => validateIosReleaseWorkflow(signedNoFence), /expected_sha/);
  assert.throws(
    () => validateAndroidReleaseWorkflow(androidWorkflow.replace('EXPECTED_SHA: ${{ inputs.expected_sha }}', 'EXPECTED_SHA: ""')),
    /expected_sha/,
  );
});

test('mutation: rejects missing GCP revoke before xcodebuild -exportArchive', () => {
  const noRevoke = iosWorkflow.replace(/gcloud auth revoke --all --quiet \|\| true/, 'echo "skipped revoke"');
  assert.throws(() => validateIosReleaseWorkflow(noRevoke), /revoke GCP auth/);

  const revokeAfterExport = iosWorkflow
    .replace(/gcloud auth revoke --all --quiet \|\| true/, 'echo "deferred"')
    .replace(
      'if [ "$SKIP_UPLOAD" != "true" ]; then',
      'gcloud auth revoke --all --quiet || true\n          if [ "$SKIP_UPLOAD" != "true" ]; then',
    );
  assert.throws(() => validateIosReleaseWorkflow(revokeAfterExport), /BEFORE xcodebuild -exportArchive/);
});

test('mutation: rejects ${{ expression interpolation in Gradle or version run: blocks', () => {
  const exprInVersionRun = androidWorkflow.replace(
    'VERSION_NAME="${VERSION_NAME:-1.0.0}"',
    'VERSION_NAME="${{ inputs.version_name }}"',
  );
  assert.throws(() => validateAndroidReleaseWorkflow(exprInVersionRun), /run: block must not contain \$\{\{/);

  const exprInGradleRun = androidWorkflow.replace(
    '-PversionName="$VERSION_NAME"',
    '-PversionName="${{ inputs.version_name }}"',
  );
  assert.throws(() => validateAndroidReleaseWorkflow(exprInGradleRun), /run: block must not contain \$\{\{/);
});

test('mutation: rejects missing umask 077, chmod 600, or if: always() rm -f cleanup', () => {
  assert.throws(
    () => validateAndroidReleaseWorkflow(androidWorkflow.replace('umask 077', 'umask 022')),
    /umask 077/,
  );
  assert.throws(
    () => validateAndroidReleaseWorkflow(androidWorkflow.replace('chmod 600 "$KS"', 'chmod 644 "$KS"')),
    /chmod 600/,
  );
  assert.throws(
    () => validateAndroidReleaseWorkflow(androidWorkflow.replace('rm -f "$RUNNER_TEMP/release.jks"', 'echo "skip rm"')),
    /\$RUNNER_TEMP\/release\.jks/,
  );
  assert.throws(
    () => validateIosReleaseWorkflow(iosWorkflow.replace('chmod 600 "$KEY_PATH"', 'chmod 644 "$KEY_PATH"')),
    /chmod 600/,
  );
});

test('mutation: rejects debug signing fallback in Android build.gradle.kts', () => {
  const debugFallback = androidGradle.replace(
    'signingConfig = signingConfigs.getByName("release")',
    'signingConfig = signingConfigs.getByName("debug")',
  );
  assert.throws(() => validateAndroidBuildGradle(debugFallback), /debug signing/);
});

test('mutation: rejects non-1024x1024 or non-opaque AppIcon PNGs', () => {
  validateAppIconPng(makeFakePng());
  assert.throws(() => validateAppIconPng(makeFakePng({ width: 512 })), /width must be 1024/);
  assert.throws(() => validateAppIconPng(makeFakePng({ colorType: 6 })), /colorType must be 2/);
  assert.throws(() => validateAppIconPng(makeFakePng({ includeTrns: true })), /tRNS/);
});
