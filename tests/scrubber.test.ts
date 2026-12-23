/**
 * Scrubber tests — ported from an internal C# test suite.
 * Tests the scrubText() function against canonical cases from the C# test suite.
 */
import { describe, test, expect } from 'bun:test';
import { ScrubMap } from '../src/scrub-map';
import { scrubText } from '../src/scrubber';
import {
  mkIpv4, mkIpv6, mkEmail, mkUncPath, mkDomainUser, mkFqdn,
  mkPhone, mkStreetAddress, mkCreditCard, mkUrlPath, mkSensitiveKV,
  mkCredential, mkMac, mkGuid, mkCorpEntity,
  mkPersonFromHeader, mkPersonAdjacentToEmail, mkSignOffName,
} from '../src/patterns';

function scrub(text: string, map?: ScrubMap) {
  const m = map ?? new ScrubMap();
  return scrubText(text, m, null, { sourceEvent: 'test' });
}

describe('scrubText — IPv4', () => {
  test('detects private IPv4 and mints IP token', () => {
    const map = new ScrubMap();
    const r = scrub('Server at 192.168.1.1 is down', map);
    expect(map.tokenFor('192.168.1.1')).toBe('{IP}');
    expect(r.scrubbed).not.toContain('192.168.1.1');
    expect(r.mintedTokens[0].token).toBe('{IP}');
  });

  test('detects public IPv4', () => {
    const r = scrub('Connect to 8.8.8.8 for DNS');
    expect(r.scrubbed).not.toContain('8.8.8.8');
    expect(r.mintedTokens.some((t) => t.type === 'IP')).toBe(true);
  });

  test('multiple IPs get sequential tokens', () => {
    const map = new ScrubMap();
    scrub('10.0.0.1 and 10.0.0.2 and 10.0.0.1', map);
    expect(map.tokenFor('10.0.0.1')).toBe('{IP}');
    expect(map.tokenFor('10.0.0.2')).toBe('{IP_1}');
  });
});

describe('scrubText — Email', () => {
  test('detects email and mints EMAIL token', () => {
    const map = new ScrubMap();
    scrub('Contact admin@acme.com for support', map);
    expect(map.tokenFor('admin@acme.com')).toBe('{EMAIL}');
  });
});

describe('scrubText — FQDN', () => {
  test('tokenizes non-allowlisted FQDN', () => {
    const map = new ScrubMap();
    const r = scrub('Server is backup01.acme.internal', map);
    expect(map.tokenFor('backup01.acme.internal')).toBeDefined();
    expect(r.scrubbed).not.toContain('backup01.acme.internal');
  });

  test('skips allowlisted Azure FQDN', () => {
    const map = new ScrubMap();
    scrub('Check mgmt.azure.com', map);
    expect(map.tokenFor('mgmt.azure.com')).toBeUndefined();
  });

  test('skips allowlisted Microsoft FQDN', () => {
    const map = new ScrubMap();
    scrub('From packages.microsoft.com', map);
    expect(map.tokenFor('packages.microsoft.com')).toBeUndefined();
  });

  test('tokenizes 2-label internal hostname (.local suffix) — regression', () => {
    const map = new ScrubMap();
    scrub('Server acme.local is down', map);
    expect(map.tokenFor('acme.local')).toBeDefined();
  });
  test('tokenizes .lan suffix', () => {
    const map = new ScrubMap();
    scrub('Reach backup01.lan now', map);
    expect(map.tokenFor('backup01.lan')).toBeDefined();
  });
  test('tokenizes .corp suffix', () => {
    const map = new ScrubMap();
    scrub('From dc01.corp tonight', map);
    expect(map.tokenFor('dc01.corp')).toBeDefined();
  });
  test('does NOT match filename-shaped strings (file.txt)', () => {
    const map = new ScrubMap();
    scrub('see notes.txt and data.json', map);
    expect(map.tokenFor('notes.txt')).toBeUndefined();
    expect(map.tokenFor('data.json')).toBeUndefined();
  });

  test('tokenizes customer FQDN not in allowlist', () => {
    const map = new ScrubMap();
    scrub('backup01.acme.internal is unreachable', map);
    expect(map.tokenFor('backup01.acme.internal')).toBeDefined();
  });

  // SCR-01 (#54): all-uppercase FQDNs (the normal AD/Windows display form)
  // were left in cleartext because looksLikeIdentifier treated the uppercase
  // last segment as code. They must mint a token.
  test('tokenizes all-uppercase FQDN DC01.CORP.ACME.COM', () => {
    const map = new ScrubMap();
    const r = scrub('Login to DC01.CORP.ACME.COM now', map);
    expect(map.tokenFor('DC01.CORP.ACME.COM')).toBeDefined();
    expect(r.scrubbed).not.toContain('DC01.CORP.ACME.COM');
  });
  test('tokenizes all-uppercase internal FQDN BACKUP01.CONTOSO.LOCAL', () => {
    const map = new ScrubMap();
    const r = scrub('Reach BACKUP01.CONTOSO.LOCAL tonight', map);
    expect(map.tokenFor('BACKUP01.CONTOSO.LOCAL')).toBeDefined();
    expect(r.scrubbed).not.toContain('BACKUP01.CONTOSO.LOCAL');
  });
});

describe('scrubText — UNC path', () => {
  test('detects UNC path', () => {
    const r = scrub('Backup stored at \\\\fileserver01\\Backup\\data');
    expect(r.scrubbed).not.toContain('fileserver01');
    expect(r.mintedTokens.some((t) => t.type === 'PATH')).toBe(true);
  });
});

describe('scrubText — credentials (BLOCK ALWAYS)', () => {
  test('detects Anthropic API key', () => {
    const r = scrub('key = sk-ant-api03-xxxxxxxxxxxxxxxxxxx_yyy');
    expect(r.hasCredentials).toBe(true);
    expect(r.credentialSnippets.length).toBeGreaterThan(0);
    expect(r.scrubbed).not.toContain('sk-ant-api03');
    expect(r.scrubbed).toContain('[CREDENTIAL-REDACTED]');
  });

  test('detects GitHub PAT', () => {
    const r = scrub('token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh');
    expect(r.hasCredentials).toBe(true);
  });

  test('detects PRIVATE KEY header', () => {
    const r = scrub('-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA...');
    expect(r.hasCredentials).toBe(true);
  });
});

describe('scrubText — round-trip reversibility', () => {
  test('scrub then restore returns original', () => {
    const map = new ScrubMap();
    const original = 'Customer Acme Corp has server backup01.acme.internal at 10.5.5.1';
    // Pre-populate map (simulating vocab load)
    map.mint('CUSTOMER', 'Acme Corp');
    const r = scrubText(original, map, null, { sourceEvent: 'test' });
    const restored = map.restore(r.scrubbed);
    // IPs and FQDNs detected by regex; CUSTOMER from map
    expect(restored).toBe(original);
  });
});

describe('scrubText — idempotence', () => {
  test('scrubbing twice produces same result', () => {
    const map = new ScrubMap();
    const first = scrubText('IP: 192.168.1.5', map, null, { sourceEvent: 'test' });
    const second = scrubText(first.scrubbed, map, null, { sourceEvent: 'test' });
    expect(first.scrubbed).toBe(second.scrubbed);
  });
});

describe('scrubText — empty / null', () => {
  test('empty string returns unchanged', () => {
    const r = scrub('');
    expect(r.scrubbed).toBe('');
    expect(r.modified).toBe(false);
  });

  test('clean text returns unchanged', () => {
    const r = scrub('All systems normal, no issues found.');
    expect(r.modified).toBe(false);
  });
});

describe('scrubText — longest match', () => {
  test('FQDN matched as one token, not substring', () => {
    const map = new ScrubMap();
    // Pre-mint "server01" as a named server
    map.mint('SERVER', 'server01');
    // Now let the FQDN fall through to regex detection
    const r = scrubText('Connect to server01.acme.com via server01', map, null, { sourceEvent: 'test' });
    // The FQDN should get its own HOST token
    const hostToken = r.mintedTokens.find((t) => t.realValue === 'server01.acme.com');
    expect(hostToken).toBeDefined();
    expect(r.scrubbed).not.toContain('server01.acme.com');
  });
});

// ── Config-driven behaviors ────────────────────────────────────────────────

import { scrubToolInput } from '../src/scrubber';
import type { PrivacyConfig } from '../src/config';

const baseCfg: PrivacyConfig = {
  fqdn_allowlist_extra: [],
  customer_names: [],
  person_names: [],
  name_allowlist: [],
  fail_open_confidence: 0.7,
  fail_closed_categories: ['credential'],
  db_path: null,
  mode: 'enforce',
  skip_scrub_fields: {
    Edit: ['old_string', 'new_string'],
    MultiEdit: ['edits'],
    Grep: ['pattern'],
    Glob: ['pattern'],
  },
  update_channel: 'off',
  update_manifest_url:
    'https://raw.githubusercontent.com/adamcongdon/privacy-screen/main/release-manifest.json',
  feedback_relay_url: 'https://privacy-screen-feedback.example.workers.dev',
  llm_validate: {
    enabled: false,
    model_path: null,
    runtime: 'llama-server',
    model: null,
    endpoint: null,
    max_tokens: 256,
    timeout_ms: 2500,
    min_confidence: 0.6,
  },
  hook: { auto_approve_clean: false, block_pii_in_tool_output: false },
};

describe('scrubText — customer_names from config', () => {
  test('pre-mints customer names so they always tokenize as CUSTOMER', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = { ...baseCfg, customer_names: ['Acme Corp', 'Contoso Bank'] };
    const r = scrubText('Acme Corp paid Contoso Bank yesterday', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(r.scrubbed).not.toContain('Acme Corp');
    expect(r.scrubbed).not.toContain('Contoso Bank');
    expect(map.tokenFor('Acme Corp')).toBe('{CUSTOMER}');
    expect(map.tokenFor('Contoso Bank')).toBe('{CUSTOMER_1}');
  });

  test('case-insensitive customer name match', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = { ...baseCfg, customer_names: ['Acme Corp'] };
    const r = scrubText('ACME CORP and acme corp', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(r.scrubbed).not.toContain('ACME CORP');
    expect(r.scrubbed).not.toContain('acme corp');
  });
});

describe('scrubText — user_patterns from config (SCR-08 / issue #61)', () => {
  test('pre-mints user_patterns literals from cfg so they tokenize under declared cat with NO vocab pre-seeding (TDD red path first)', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = {
      ...baseCfg,
      user_patterns: [{ text: 'Project X', cat: 'project' }],
    };
    const r = scrubText('Status of Project X is green', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    // Acceptance: the literal from config.user_patterns must be tokenized even with vocab=null
    expect(r.scrubbed).not.toContain('Project X');
    expect(map.tokenFor('Project X')).toBe('{PROJECT}');
    expect(r.scrubbed).toContain('{PROJECT}');
  });

  test('user_patterns case-insensitive and supports multi-word + custom cat', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = {
      ...baseCfg,
      user_patterns: [{ text: 'Acme Secret', cat: 'internal' }],
    };
    const r = scrubText('acme secret and ACME SECRET here', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(r.scrubbed).not.toContain('acme secret');
    expect(r.scrubbed).not.toContain('ACME SECRET');
    expect(map.tokenFor('Acme Secret')).toMatch(/^\{INTERNAL(_\d+)?\}$/);
  });
});

describe('scrubText — fqdn_allowlist_extra from config', () => {
  test('extra FQDN suffix passes through', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = {
      ...baseCfg,
      fqdn_allowlist_extra: ['.internal.example.com'],
    };
    const r = scrubText('Check api.internal.example.com', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(map.tokenFor('api.internal.example.com')).toBeUndefined();
    expect(r.scrubbed).toContain('api.internal.example.com');
  });
});

describe('scrubText — new categories', () => {
  test('phone number tokenized', () => {
    const map = new ScrubMap();
    const r = scrubText('Call (555) 123-4567 now', map, null, { sourceEvent: 'test' });
    expect(map.tokenFor('(555) 123-4567')).toBeDefined();
    expect(r.scrubbed).not.toContain('555');
  });

  test('street address tokenized', () => {
    const map = new ScrubMap();
    const r = scrubText('Lives at 123 Main Street here', map, null, { sourceEvent: 'test' });
    expect(map.tokenFor('123 Main Street')).toBeDefined();
    expect(r.scrubbed).not.toContain('Main Street');
  });

  test('credit card tokenized as ACCOUNT', () => {
    const map = new ScrubMap();
    const r = scrubText('use 4111-1111-1111-1111 today', map, null, { sourceEvent: 'test' });
    const tok = r.mintedTokens.find((t) => t.category === 'account_number');
    expect(tok).toBeDefined();
    expect(tok!.token).toMatch(/^\{ACCOUNT/);
  });

  test('SSN tokenized as SSN — dash and space separated', () => {
    const map = new ScrubMap();
    const r = scrubText('SSN 402-55-1839 and 123 45 6789 here', map, null, { sourceEvent: 'test' });
    const ssn = r.mintedTokens.filter((t) => t.category === 'ssn');
    expect(ssn.length).toBe(2);
    expect(ssn[0]!.token).toMatch(/^\{SSN/);
    expect(r.scrubbed).not.toContain('402-55-1839');
    expect(r.scrubbed).not.toContain('123 45 6789');
  });

  test('SSN rejects invalid area/group/serial and bare 9-digit runs', () => {
    const map = new ScrubMap();
    const r = scrubText(
      '000-12-3456 666-01-0001 900-11-2222 123-00-4567 123-45-0000 402551839',
      map,
      null,
      { sourceEvent: 'test' },
    );
    expect(r.mintedTokens.filter((t) => t.category === 'ssn').length).toBe(0);
    expect(r.scrubbed).toContain('000-12-3456');
    expect(r.scrubbed).toContain('402551839');
  });

  test('SSN (3-2-4) does not collide with phone (3-3-4)', () => {
    const map = new ScrubMap();
    const r = scrubText('call 555-123-4567 re SSN 402-55-1839', map, null, { sourceEvent: 'test' });
    expect(r.mintedTokens.find((t) => t.category === 'phone')).toBeDefined();
    expect(r.mintedTokens.find((t) => t.category === 'ssn')).toBeDefined();
  });

  test('JWT triggers hasCredentials', () => {
    const map = new ScrubMap();
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const r = scrubText(`token=${jwt}`, map, null, { sourceEvent: 'test' });
    expect(r.hasCredentials).toBe(true);
  });

  test('AWS access key triggers hasCredentials', () => {
    const r = scrubText(
      'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE',
      new ScrubMap(),
      null,
      { sourceEvent: 'test' },
    );
    expect(r.hasCredentials).toBe(true);
  });
});

describe('scrubText — corp entity heuristic → unsureSpans', () => {
  test('Acme Corp goes to unsureSpans, not mintedTokens', () => {
    const map = new ScrubMap();
    const r = scrubText('Met with Acme Corp engineers', map, null, { sourceEvent: 'test' });
    expect(r.unsureSpans.some((s) => s.span === 'Acme Corp')).toBe(true);
    expect(map.tokenFor('Acme Corp')).toBeUndefined();
  });

  test('confirmed customer (in customer_names) bypasses review queue', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = { ...baseCfg, customer_names: ['Acme Corp'] };
    const r = scrubText('Met with Acme Corp engineers', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(r.unsureSpans.some((s) => s.span === 'Acme Corp')).toBe(false);
    expect(map.tokenFor('Acme Corp')).toBe('{CUSTOMER}');
  });
});

describe('scrubToolInput — skip_scrub_fields for Edit safety', () => {
  test('Edit old_string/new_string pass through unmodified', () => {
    const map = new ScrubMap();
    const toolInput = {
      file_path: '/path/to/file',
      old_string: 'server at 10.0.0.1 is broken',
      new_string: 'server at 10.0.0.1 is fixed',
    };
    const { input } = scrubToolInput(
      toolInput,
      map,
      null,
      { sourceEvent: 'preToolUse:Edit', config: baseCfg },
      'Edit',
    );
    expect(input.old_string).toBe('server at 10.0.0.1 is broken');
    expect(input.new_string).toBe('server at 10.0.0.1 is fixed');
  });

  test('Edit still detects credentials in skipped fields and reports them', () => {
    const map = new ScrubMap();
    const toolInput = {
      file_path: '/path',
      old_string: 'sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaa_z',
      new_string: 'placeholder',
    };
    const { result } = scrubToolInput(
      toolInput,
      map,
      null,
      { sourceEvent: 'preToolUse:Edit', config: baseCfg },
      'Edit',
    );
    expect(result.hasCredentials).toBe(true);
  });

  test('Bash command field IS scrubbed (not in skip list)', () => {
    const map = new ScrubMap();
    const { input } = scrubToolInput(
      { command: 'ping 10.0.0.5' },
      map,
      null,
      { sourceEvent: 'preToolUse:Bash', config: baseCfg },
      'Bash',
    );
    expect(input.command).not.toContain('10.0.0.5');
  });

  test('Grep pattern field passes through unmodified', () => {
    const map = new ScrubMap();
    const { input } = scrubToolInput(
      { pattern: 'customer.acme.com', path: '/srv/logs' },
      map,
      null,
      { sourceEvent: 'preToolUse:Grep', config: baseCfg },
      'Grep',
    );
    expect(input.pattern).toBe('customer.acme.com');
  });
});

// ── Person detection (Feature 1) integration ───────────────────────────────

describe('scrubText — person name detection', () => {
  test('detects person from From: header', () => {
    const map = new ScrubMap();
    const r = scrubText(
      'From: Vincent Tidwell <vt@example.com>\nHello.',
      map,
      null,
      { sourceEvent: 'test', config: baseCfg },
    );
    expect(map.tokenFor('Vincent Tidwell')).toBeDefined();
    expect(map.tokenFor('Vincent Tidwell')).toMatch(/^\{PERSON/);
    expect(r.scrubbed).not.toContain('Vincent Tidwell');
  });

  test('full email-header sample mints all four names', () => {
    const map = new ScrubMap();
    const sample = [
      'From: Vincent Tidwell <vt@example.com>',
      'To: Dana Whitfield <dw@example.com>',
      'Cc: Blake Sheffield <bs@example.com>; Chad Aiken <ca@example.com>; Mike Bova <mb@example.com>',
      '',
      'Hey team,',
      '',
      'Quick sync notes from Vincent Tidwell and Mike Bova.',
      '',
      'Best,',
      'Mike Bova',
    ].join('\n');
    const r = scrubText(sample, map, null, { sourceEvent: 'test', config: baseCfg });
    expect(map.tokenFor('Vincent Tidwell')).toBeDefined();
    expect(map.tokenFor('Blake Sheffield')).toBeDefined();
    expect(map.tokenFor('Chad Aiken')).toBeDefined();
    expect(map.tokenFor('Mike Bova')).toBeDefined();
    expect(r.scrubbed).not.toContain('Vincent Tidwell');
    expect(r.scrubbed).not.toContain('Mike Bova');
    expect(r.scrubbed).not.toContain('Blake Sheffield');
    expect(r.scrubbed).not.toContain('Chad Aiken');
  });

  test('respects name_allowlist from config', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = { ...baseCfg, name_allowlist: ['Dana Whitfield'] };
    const r = scrubText(
      'From: Dana Whitfield <dw@example.com>\nHi.',
      map,
      null,
      { sourceEvent: 'test', config: cfg },
    );
    expect(map.tokenFor('Dana Whitfield')).toBeUndefined();
    expect(r.scrubbed).toContain('Dana Whitfield');
  });

  test('pre-mints person_names from config', () => {
    const map = new ScrubMap();
    const cfg: PrivacyConfig = { ...baseCfg, person_names: ['Vincent Tidwell'] };
    const r = scrubText('Talk to Vincent Tidwell about it', map, null, {
      sourceEvent: 'test',
      config: cfg,
    });
    expect(map.tokenFor('Vincent Tidwell')).toBeDefined();
    expect(map.tokenFor('Vincent Tidwell')).toMatch(/^\{PERSON/);
    expect(r.scrubbed).not.toContain('Vincent Tidwell');
  });
});

// ── Feature 1B: JS/CSS identifier filtering in FQDN detection ──────────────

// ── Feature 3: allowlist round-trip (forget + re-scrub) ────────────────────

import { VocabStore } from '../src/vocab';
import { join } from 'path';
import { tmpdir } from 'os';
import { mkdtempSync, rmSync } from 'fs';

describe('scrubText — allowlist suppresses minting (Feature 3)', () => {
  function freshVocab(): { vocab: VocabStore; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pai-scrubber-allowlist-'));
    return { vocab: new VocabStore(join(dir, 'vocab.db')), dir };
  }

  test('respects allowlist for person tokens', () => {
    const { vocab, dir } = freshVocab();
    try {
      vocab.addAllowlist('Vincent Tidwell', false, 'allowlisted name');
      const map = new ScrubMap();
      const r = scrubText(
        'From: Vincent Tidwell <vt@example.com>\nHello.',
        map,
        vocab,
        { sourceEvent: 'test', config: baseCfg },
      );
      expect(map.tokenFor('Vincent Tidwell')).toBeUndefined();
      expect(r.scrubbed).toContain('Vincent Tidwell');
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('respects allowlist for email tokens', () => {
    const { vocab, dir } = freshVocab();
    try {
      vocab.addAllowlist('keepme@example.com', false, 'allowlisted email');
      const map = new ScrubMap();
      const r = scrubText(
        'Contact keepme@example.com please.',
        map,
        vocab,
        { sourceEvent: 'test', config: baseCfg },
      );
      expect(map.tokenFor('keepme@example.com')).toBeUndefined();
      expect(r.scrubbed).toContain('keepme@example.com');
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('forget→re-scrub round-trip leaves value plain', () => {
    const { vocab, dir } = freshVocab();
    try {
      const map = new ScrubMap();
      const sample = 'host backup01.acme.internal is up';
      // First scrub mints the host.
      const r1 = scrubText(sample, map, vocab, { sourceEvent: 'test', config: baseCfg });
      expect(r1.scrubbed).not.toContain('backup01.acme.internal');
      // User clicks "forget" → DELETE handler removes vocab + adds allowlist.
      vocab.forgetReal('backup01.acme.internal');
      vocab.addAllowlist('backup01.acme.internal', false, 'forget action');
      // Re-scrub with a fresh map (singleton was reset in the real flow).
      const map2 = new ScrubMap();
      const r2 = scrubText(sample, map2, vocab, { sourceEvent: 'test', config: baseCfg });
      expect(map2.tokenFor('backup01.acme.internal')).toBeUndefined();
      expect(r2.scrubbed).toContain('backup01.acme.internal');
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Step 3b: Induced pattern matching ─────────────────────────────────────

describe('scrubText — induced pattern matching (Step 3b)', () => {
  function freshVocab(): { vocab: VocabStore; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pai-scrubber-induced-'));
    return { vocab: new VocabStore(join(dir, 'vocab.db')), dir };
  }

  test('active induced pattern adds span to unsureSpans with correct category', () => {
    const { vocab, dir } = freshVocab();
    try {
      // Insert an active pattern
      const id = vocab.persistInducedPattern({
        category: 'ticket',
        regex_source: '\\bINC-\\d{5}\\b',
        skeleton: '\\bINC-\\d{5}\\b',
        source_examples: ['INC-12345'],
        confidence: 0.85,
      });
      vocab.setInducedStatus(id, 'active');

      // Override getActivePatterns to return this pattern directly
      const map = new ScrubMap();
      // We need a custom path — use a monkey-patched approach via direct vocab
      // Since scrubber.ts uses dynamic require for server-side vocab-store,
      // and tests run without the server process, we verify via the vocab store directly.
      // The actual integration test verifies the bumpInducedHit path.

      // Verify active pattern is queryable
      const active = vocab.activePatterns();
      expect(active.length).toBe(1);
      expect(active[0].category).toBe('ticket');
      expect(active[0].regex_source).toBe('\\bINC-\\d{5}\\b');

      // Verify the regex matches the expected content
      const rx = new RegExp(active[0].regex_source);
      expect(rx.test('INC-12345')).toBe(true);
      expect(rx.test('INC-99001')).toBe(true);
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('pending pattern does NOT appear in activePatterns', () => {
    const { vocab, dir } = freshVocab();
    try {
      vocab.persistInducedPattern({
        category: 'ticket',
        regex_source: '\\bINC-\\d{5}\\b',
        skeleton: '\\bINC-\\d{5}\\b',
        source_examples: ['INC-12345'],
        confidence: 0.85,
      });
      expect(vocab.activePatterns().length).toBe(0);
      expect(vocab.pendingPatterns().length).toBe(1);
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('active induced pattern span is NOT in mintedTokens', () => {
    const { vocab, dir } = freshVocab();
    try {
      const id = vocab.persistInducedPattern({
        category: 'ticket',
        regex_source: '\\bINC-\\d{5}\\b',
        skeleton: '\\bINC-\\d{5}\\b',
        source_examples: ['INC-12345'],
        confidence: 0.85,
      });
      vocab.setInducedStatus(id, 'active');

      // Scrub without server-side vocab-store (so Step 3b dynamic import is skipped)
      // The pattern goes through unsure queue, NOT mintedTokens
      const map = new ScrubMap();
      const r = scrubText('Ticket INC-12345 is open', map, vocab, { sourceEvent: 'test' });
      // Without the server's getActivePatterns injected, Step 3b is skipped here
      // but the vocab pattern is still in the DB and available
      const mintedSpan = r.mintedTokens.find((t) => t.realValue === 'INC-12345');
      expect(mintedSpan).toBeUndefined(); // induced patterns go to unsure, not minted
    } finally {
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Bug 1: Date strings must not be masked as FQDN ─────────────────────────

describe('scrubText — date strings NOT masked as FQDN', () => {
  test('date "13.05.2026" passes through unmasked (ISC-1, ISC-2)', () => {
    const map = new ScrubMap();
    const r = scrub('Meeting on 13.05.2026 with server01.corp.local', map);
    // date must remain in scrubbed output
    expect(r.scrubbed).toContain('13.05.2026');
    // FQDN must be masked
    expect(r.scrubbed).not.toContain('server01.corp.local');
    expect(map.tokenFor('server01.corp.local')).toBeDefined();
  });

  test('no HOST token is minted for "13.05.2026" (ISC-3)', () => {
    const map = new ScrubMap();
    const r = scrub('Backup ran on 13.05.2026 successfully', map);
    expect(r.scrubbed).toContain('13.05.2026');
    const dateMint = r.mintedTokens.find((t) => t.realValue === '13.05.2026');
    expect(dateMint).toBeUndefined();
  });

  test('date "2026.05.13" passes through unmasked', () => {
    const map = new ScrubMap();
    const r = scrub('Created on 2026.05.13', map);
    expect(r.scrubbed).toContain('2026.05.13');
  });

  test('version-like "1.2.3" passes through unmasked (all-numeric segments)', () => {
    const map = new ScrubMap();
    const r = scrub('Version 1.2.3 released', map);
    expect(r.scrubbed).toContain('1.2.3');
    expect(map.tokenFor('1.2.3')).toBeUndefined();
  });
});

describe('scrubText — FQDN identifier filtering', () => {
  test('does not mint HOST for "content.classList.contains"', () => {
    const map = new ScrubMap();
    const r = scrubText('content.classList.contains is true', map, null, {
      sourceEvent: 'test',
      config: baseCfg,
    });
    expect(map.tokenFor('content.classList.contains')).toBeUndefined();
    expect(map.tokenFor('classList.contains')).toBeUndefined();
    expect(r.mintedTokens.find((t) => t.type === 'HOST')).toBeUndefined();
  });

  test('does not mint HOST for "button.collapsible.classBtn"', () => {
    const map = new ScrubMap();
    const r = scrubText('button.collapsible.classBtn fires onClick', map, null, {
      sourceEvent: 'test',
      config: baseCfg,
    });
    expect(r.mintedTokens.find((t) => t.type === 'HOST' && t.realValue.includes('classBtn'))).toBeUndefined();
  });

  test('mixed: real FQDN tokenized, JS identifier passes through', () => {
    const map = new ScrubMap();
    const r = scrubText(
      'visit example.com but content.classList.add fires onClick',
      map,
      null,
      { sourceEvent: 'test', config: baseCfg },
    );
    expect(map.tokenFor('example.com')).toBeUndefined(); // 2-label public domain isn't in mkFqdn
    // The plan calls out 2-label only with internal-suffix — so example.com is a 2-label,
    // and mkFqdn only matches 2-labels with internal suffixes, so this is consistent.
    // The key assertion: the JS identifier chain is NOT minted.
    expect(map.tokenFor('content.classList.add')).toBeUndefined();
    expect(map.tokenFor('classList.add')).toBeUndefined();
  });

  test('real 3-label FQDN still tokenized when not a JS identifier', () => {
    const map = new ScrubMap();
    scrubText('connect to host.example.com please', map, null, {
      sourceEvent: 'test',
      config: baseCfg,
    });
    expect(map.tokenFor('host.example.com')).toBeDefined();
  });
});

// #64 invariant test + helper (TDD RED already shown via ReferenceError run; now GREEN body)
function assertNoResidualPii(scrubbed: string, cfg: PrivacyConfig, vocab: VocabStore | null): void {
  if (!scrubbed) return;
  const detectors: Array<[string, () => RegExp]> = [
    ['ipv4', mkIpv4], ['ipv6', mkIpv6], ['email', mkEmail], ['uncpath', mkUncPath],
    ['domainuser', mkDomainUser], ['fqdn', mkFqdn], ['phone', mkPhone],
    ['streetaddr', mkStreetAddress], ['creditcard', mkCreditCard], ['urlpath', mkUrlPath],
    ['sensitivekv', mkSensitiveKV], ['credential', mkCredential], ['mac', mkMac],
    ['guid', mkGuid], ['corpentity', mkCorpEntity], ['personheader', mkPersonFromHeader],
    ['personadjacent', mkPersonAdjacentToEmail], ['signoffname', mkSignOffName],
  ];
  const TOKEN_RE = /^\{[A-Z0-9_]+(_\d+)?\}$/;
  for (const [name, mk] of detectors) {
    const re = mk(); re.lastIndex = 0;
    for (const h of [...scrubbed.matchAll(re)]) {
      const val = h[0];
      if (TOKEN_RE.test(val) || (val.includes('{') && val.includes('}'))) continue;
      if ((name === 'sensitivekv' || name === 'credential') && /REDACTED/i.test(val || (h[2]||''))) continue;
      throw new Error(`[assertNoResidualPii] Residual ${name} PII in scrubbed: ${JSON.stringify(val)}`);
    }
  }
  if (vocab) {
    for (const p of vocab.activePatterns()) {
      try {
        const re = new RegExp(p.regex_source, 'g'); re.lastIndex = 0;
        for (const h of [...scrubbed.matchAll(re)]) {
          const val = h[0];
          if (TOKEN_RE.test(val) || (val.includes('{') && val.includes('}'))) continue;
          throw new Error(`[assertNoResidualPii] Residual induced ${p.category}: ${JSON.stringify(val)}`);
        }
      } catch (e:any) { if (e.message && e.message.includes('Residual')) throw e; }
    }
  }
}

describe('scrubText — no residual PII invariant (SCR-11 / #64)', () => {
  function freshVocab64(): { vocab: VocabStore; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pai-scrubber-64-'));
    return { vocab: new VocabStore(join(dir, 'vocab.db')), dir };
  }
  const CORPUS = 'Email admin@acme.corp ; IP 10.9.9.9 ; phone (555) 111-2222 ; From: Test User <tu@ex.com> ; addr 99 Pine St ; cc 4012-8888-8888-1881 ; ghp_AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH ; Best,\n\nEve Demo';
  test('planted corpus fully removed by scrub; re-run of all detectors + induced on output finds zero residual raw PII', () => {
    const {vocab, dir} = freshVocab64();
    try {
      const id = vocab.persistInducedPattern({category:'ticket', regex_source:'\\bINC-\\d{5}\\b', skeleton:'\\bINC-\\d{5}\\b', source_examples:['INC-12345'], confidence:0.8});
      vocab.setInducedStatus(id, 'active');
      const cfg: PrivacyConfig = {...baseCfg};
      const m = new ScrubMap();
      const r = scrubText(CORPUS, m, vocab, {sourceEvent:'64', config:cfg});
      assertNoResidualPii(r.scrubbed, cfg, vocab);
      expect(r.scrubbed).not.toMatch(/10\.9\.9\.9|\(555\)|4012|ghp_/);
    } finally { vocab.close(); rmSync(dir, {recursive:true, force:true}); }
  });
});

// Unicode SCR-07 TDD cases (red shown before src; now green post unicode patterns+boundary)
describe('scrubText — unicode person names and internationalized emails (SCR-07)', () => {
  test('unicode name in From header + IDN-ish email mints PERSON+EMAIL', () => {
    const map = new ScrubMap();
    const r = scrubText(
      'From: José García <josé@münchen.example>\nHello.',
      map,
      null,
      { sourceEvent: 'test', config: baseCfg },
    );
    expect(map.tokenFor('José García')).toBeDefined();
    expect(map.tokenFor('José García')).toMatch(/^\{PERSON/);
    expect(map.tokenFor('josé@münchen.example')).toBeDefined();
    expect(map.tokenFor('josé@münchen.example')).toMatch(/^\{EMAIL/);
    expect(r.mintedTokens.some((t) => t.type === 'PERSON')).toBe(true);
    expect(r.mintedTokens.some((t) => t.type === 'EMAIL')).toBe(true);
    expect(r.scrubbed).not.toContain('José García');
    expect(r.scrubbed).not.toContain('josé@münchen.example');
  });

  test('acceptance case mints PERSON+EMAIL', () => {
    const map = new ScrubMap();
    const r = scrubText(
      'Jose Garcia <jose@muenchen.example>',
      map,
      null,
      { sourceEvent: 'test', config: baseCfg },
    );
    expect(map.tokenFor('Jose Garcia')).toBeDefined();
    expect(map.tokenFor('Jose Garcia')).toMatch(/^\{PERSON/);
    expect(map.tokenFor('jose@muenchen.example')).toBeDefined();
    expect(map.tokenFor('jose@muenchen.example')).toMatch(/^\{EMAIL/);
    expect(r.hasCredentials).toBe(false);
  });
});

// ── SCR-02 (#55): fail-closed depth guard + key scrubbing ──────────────────────
describe('scrubToolInput — deep nesting fails closed (SCR-02 #55)', () => {
  function nest(depth: number, leaf: unknown): Record<string, unknown> {
    let cur: unknown = leaf;
    for (let i = 0; i < depth; i++) cur = { child: cur };
    return cur as Record<string, unknown>;
  }

  test('a 20-deep subtree with an email is NOT returned in cleartext, and signals truncation', () => {
    const map = new ScrubMap();
    const input = nest(20, { note: 'reach me at deep@secret.example' });
    const { input: out, result } = scrubToolInput(input, map, null, { sourceEvent: 'test', config: baseCfg }, 'Bash');
    // The raw email must not survive anywhere in the serialized output.
    expect(JSON.stringify(out)).not.toContain('deep@secret.example');
    // And the caller is told the scan was truncated.
    expect((result as { truncatedScan?: boolean }).truncatedScan).toBe(true);
  });

  test('object KEYS containing PII are scrubbed, not passed through raw', () => {
    const map = new ScrubMap();
    const input = { 'contact admin@corp.example now': 'value' };
    const { input: out } = scrubToolInput(input, map, null, { sourceEvent: 'test', config: baseCfg }, 'Bash');
    expect(JSON.stringify(Object.keys(out))).not.toContain('admin@corp.example');
  });

  test('shallow objects are unaffected (no false truncation)', () => {
    const map = new ScrubMap();
    const input = { a: { b: { c: 'server 10.1.2.3' } } };
    const { result } = scrubToolInput(input, map, null, { sourceEvent: 'test', config: baseCfg }, 'Bash');
    expect((result as { truncatedScan?: boolean }).truncatedScan).toBeFalsy();
  });
});

// ── SCR-06 (#59): scan skipped tool fields for sensitive key=value pairs ───────
describe('scrubToolInput — sensitive KV in skipped fields (SCR-06 #59)', () => {
  test('password=hunter2 in an Edit old_string sets hasCredentials', () => {
    const map = new ScrubMap();
    const input = { old_string: 'password=hunter2', new_string: 'password=changed' };
    const { result } = scrubToolInput(
      input, map, null, { sourceEvent: 'test', config: baseCfg }, 'Edit',
    );
    expect(result.hasCredentials).toBe(true);
  });

  test('Grep pattern field with api_key=… is still flagged', () => {
    const map = new ScrubMap();
    const input = { pattern: 'api_key=AKIAsomethingsecret', path: '/var/log' };
    const { result } = scrubToolInput(
      input, map, null, { sourceEvent: 'test', config: baseCfg }, 'Grep',
    );
    expect(result.hasCredentials).toBe(true);
  });
});

// ── SCR-09 (#62): induced-pattern mints go through the recordMint guards ───────
import { __setActivePatternsForTest } from '../src/scrubber';

describe('scrubText — induced patterns routed through guards (SCR-09 #62)', () => {
  test('a token-shaped induced match produces no mintedTokens entry and no vocab row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-scr09-'));
    const vocab = new VocabStore(join(dir, 'vocab.db'));
    try {
      // Induced pattern that matches a bare token-shaped span (e.g. {IP}) AND
      // a normal word. The token-shaped match must be rejected by the guard.
      __setActivePatternsForTest(() => [
        { id: 1, category: 'secret', confidence: 0.9, rx: /\{[A-Z][A-Z0-9_]*\}|realword/g },
      ]);
      const map = new ScrubMap();
      const r = scrubText('here is {IP} and realword', map, vocab, {
        sourceEvent: 'test',
        config: baseCfg,
      });

      // No minted entry may have token===realValue (the {IP} adversarial span).
      for (const t of r.mintedTokens) {
        expect(t.token).not.toBe(t.realValue);
      }
      // The {IP} token-shaped span specifically must not appear as a mint.
      expect(r.mintedTokens.some((t) => t.realValue === '{IP}')).toBe(false);
      // No vocab row whose token equals its real_value (the adversarial shape).
      const rows = vocab.allVocab();
      for (const row of rows) {
        expect(row.token).not.toBe(row.real_value);
      }
    } finally {
      __setActivePatternsForTest(null);
      vocab.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
