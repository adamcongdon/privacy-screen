import { describe, test, expect } from 'bun:test';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadConfig, UPDATE_CANONICAL_URLS, LEGACY_MANIFEST_URLS } from '../src/config';

const OLD_BETA = 'https://raw.githubusercontent.com/adamcongdon/privacy-screen/beta/release-manifest-beta.json';

describe('legacy manifest URLs', () => {
  test('the old raw beta-branch URL maps to the beta-channel release asset', () => {
    expect(LEGACY_MANIFEST_URLS[OLD_BETA]).toBe(UPDATE_CANONICAL_URLS.beta);
    expect(UPDATE_CANONICAL_URLS.beta).toContain('/releases/download/beta-channel/');
  });

  test('a config saved by an older build with the raw URL loads as the new URL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-legacy-url-'));
    try {
      const p = join(dir, 'PRIVACY_CONFIG.yaml');
      writeFileSync(p, `update_channel: beta\nupdate_manifest_url: ${OLD_BETA}\n`);
      expect(loadConfig(p).update_manifest_url).toBe(UPDATE_CANONICAL_URLS.beta);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the old raw main-branch stable URL (never served a file) maps to the latest-release asset', () => {
    const RAW_MAIN = 'https://raw.githubusercontent.com/adamcongdon/privacy-screen/main/release-manifest.json';
    expect(LEGACY_MANIFEST_URLS[RAW_MAIN]).toBe(UPDATE_CANONICAL_URLS.stable);
  });

  test('a custom manifest URL is left alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-legacy-url-'));
    try {
      const p = join(dir, 'PRIVACY_CONFIG.yaml');
      writeFileSync(p, `update_channel: beta\nupdate_manifest_url: https://updates.example/m.json\n`);
      expect(loadConfig(p).update_manifest_url).toBe('https://updates.example/m.json');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
