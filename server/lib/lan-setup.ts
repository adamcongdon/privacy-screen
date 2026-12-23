/**
 * What LAN mode keeps on disk, all under ~/.privacy-screen/lan (owner-only):
 *   passcode.hash      argon2id hash; the passcode itself is printed once
 *   cert.pem, key.pem  the HTTPS certificate; put your own pair here to use it
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { X509Certificate } from 'crypto';
import { homedir, hostname, networkInterfaces } from 'os';
import { isIP } from 'node:net';
import { join } from 'path';
import { normalizePasscode } from './lan-gate';

export const LAN_DEFAULT_PORT = 31443;

/** Apple rejects server certificates valid for longer than this. */
const CERT_DAYS = 825;
const CERT_NAME = 'privacy-screen LAN';
const RENEW_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;

export function lanDir(): string {
  return process.env.PRIVACY_SCREEN_LAN_DIR ?? join(homedir(), '.privacy-screen', 'lan');
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

export function readPasscodeHash(dir: string = lanDir()): string | null {
  try {
    return readFileSync(join(dir, 'passcode.hash'), 'utf-8').trim() || null;
  } catch {
    return null;
  }
}

/** Make a new passcode, keep only its hash, and return it for printing once. */
export async function setNewPasscode(dir: string = lanDir()): Promise<string> {
  // 16 characters from 32 symbols (no 0/o, 1/l) = 80 random bits.
  const symbols = 'abcdefghijkmnpqrstuvwxyz23456789';
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => symbols[b % 32]).join('');
  const passcode = chars.replace(/(.{4})(?=.)/g, '$1-');
  ensurePrivateDir(dir);
  const path = join(dir, 'passcode.hash');
  const next = `${path}.new`;
  writeFileSync(next, `${await Bun.password.hash(normalizePasscode(passcode), 'argon2id')}\n`, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, path);
  return passcode;
}

/** Host names this machine answers to: its own, plus PRIVACY_SCREEN_LAN_NAMES. */
export function lanHostNames(): Set<string> {
  const extra = (process.env.PRIVACY_SCREEN_LAN_NAMES ?? '').split(',');
  return new Set([hostname(), ...extra].map((n) => n.trim().toLowerCase()).filter(Boolean));
}

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

export interface LanCertificate {
  cert: string;
  key: string;
  fingerprint: string;
}

/** Load the certificate, creating (or renewing) a self-signed one when needed. */
export function loadCertificate(names: Iterable<string>, dir: string = lanDir()): LanCertificate {
  const certPath = join(dir, 'cert.pem');
  const keyPath = join(dir, 'key.pem');
  if (!existsSync(certPath) || !existsSync(keyPath) || isOursAndExpiring(certPath)) {
    ensurePrivateDir(dir);
    // openssl config values can't carry a stray comma or newline from a name.
    const sans = [...names].filter((n) => /^[a-z0-9.-]+$/.test(n) && !isIP(n)).map((n) => `DNS:${n}`);
    sans.push(...lanAddresses().map((ip) => `IP:${ip}`));
    if (sans.length === 0) sans.push('DNS:localhost');
    // RSA, not EC: macOS's LibreSSL writes EC keys in a form Bun's TLS rejects.
    const r = spawnSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', keyPath, '-out', certPath, '-days', String(CERT_DAYS),
        '-subj', `/CN=${CERT_NAME}`,
        '-addext', `subjectAltName=${sans.join(',')}`,
        '-addext', 'extendedKeyUsage=serverAuth',
      ],
      { encoding: 'utf-8', timeout: 20_000 },
    );
    if (r.status !== 0) {
      throw new Error(
        `could not create a certificate with openssl. Put your own cert.pem and key.pem in ${dir}. ` +
          `(${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').at(-1)})`,
      );
    }
    chmodSync(keyPath, 0o600);
  }
  const cert = readFileSync(certPath, 'utf-8');
  return {
    cert,
    key: readFileSync(keyPath, 'utf-8'),
    fingerprint: new X509Certificate(cert).fingerprint256,
  };
}

function isOursAndExpiring(certPath: string): boolean {
  const cert = new X509Certificate(readFileSync(certPath));
  return cert.subject.includes(CERT_NAME) && Date.parse(cert.validTo) - Date.now() < RENEW_BEFORE_MS;
}
