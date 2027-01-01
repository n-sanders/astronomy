import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from '../db/index.js';

export const PARENT_COOKIE_NAME = 'astro_parent_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function getOrCreateSessionSecret(db: DatabaseSync): string {
  const existing = getSetting(db, 'session_secret');
  if (existing) return existing;
  const created = crypto.randomBytes(32).toString('hex');
  setSetting(db, 'session_secret', created);
  return created;
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPinHash(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function isPinConfigured(db: DatabaseSync): boolean {
  return Boolean(getSetting(db, 'parent_pin_hash') || process.env.PARENT_PIN);
}

export function ensureEnvPinSeeded(db: DatabaseSync): void {
  const existing = getSetting(db, 'parent_pin_hash');
  if (!existing && process.env.PARENT_PIN && /^\d{4,8}$/.test(process.env.PARENT_PIN.trim())) {
    setSetting(db, 'parent_pin_hash', hashPin(process.env.PARENT_PIN.trim()));
  }
}

export function setParentPin(db: DatabaseSync, pin: string): void {
  setSetting(db, 'parent_pin_hash', hashPin(pin));
}

export function verifyParentPin(db: DatabaseSync, pin: string): boolean {
  ensureEnvPinSeeded(db);
  const hash = getSetting(db, 'parent_pin_hash');
  if (!hash) return false;
  return verifyPinHash(pin, hash);
}

export function createParentSessionToken(db: DatabaseSync): string {
  const secret = getOrCreateSessionSecret(db);
  const exp = Date.now() + SESSION_TTL_MS;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyParentSessionToken(db: DatabaseSync, token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  const secret = getOrCreateSessionSecret(db);
  const payload = `${expStr}.${nonce}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  if (sig.length !== expectedSig.length || !/^[0-9a-f]+$/i.test(sig)) {
    return false;
  }

  const sigBuf = Buffer.from(sig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export function maskApiKey(key: string | null): string {
  if (!key) return '';
  if (key.length <= 10) return '••••••••';
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}
