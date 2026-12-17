import { describe, test, expect } from 'bun:test';
import { newestBetaTag } from '../scripts/promote';

describe('promote: newestBetaTag', () => {
  test('picks the highest beta by number, not by string order', () => {
    expect(newestBetaTag(['v1.0.0-beta.9', 'v1.0.0-beta.10', 'v1.0.0-beta.2'])).toBe('v1.0.0-beta.10');
  });
  test('a newer minor wins over a higher beta number', () => {
    expect(newestBetaTag(['v1.0.0-beta.60', 'v1.1.0-beta.1'])).toBe('v1.1.0-beta.1');
  });
  test('ignores stable tags and the beta-channel tag', () => {
    expect(newestBetaTag(['v1.0.1', 'beta-channel', 'v1.0.0-beta.3'])).toBe('v1.0.0-beta.3');
  });
  test('empty when there is no beta tag', () => {
    expect(newestBetaTag(['v1.0.0'])).toBe('');
  });
});
