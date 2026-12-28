/**
 * Sealing for the company check: AES-256-GCM with KYB_DOCUMENT_KEY.
 *
 * A sealed value is version (1 byte), IV (12), tag (16), ciphertext. It is
 * bound to a label (which record it belongs to), so a value copied onto another
 * record does not open. Nothing here logs what it seals.
 *
 * Production has no fallback: without the key nothing is stored or read, and
 * the boot check refuses to start (lib/env.ts). Elsewhere, with no key set, a
 * random one is made once in `.kyb-document-key.local`, which git ignores.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseKybDocumentKey } from '../compliance/own-kyb.ts';

export class KybKeyError extends Error {
  constructor() {
    super('KYB_DOCUMENT_KEY is missing or is not 32 bytes, so company documents cannot be stored or read.');
    this.name = 'KybKeyError';
  }
}

const DEV_KEY_FILE = '.kyb-document-key.local';

function devKey(): Buffer {
  const path = join(process.cwd(), DEV_KEY_FILE);
  if (!existsSync(path)) {
    try {
      writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    } catch {
      /* another instance made it first */
    }
  }
  const key = parseKybDocumentKey(readFileSync(path, 'utf8'));
  if (!key) throw new KybKeyError();
  return key;
}

export function kybDocumentKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (env.KYB_DOCUMENT_KEY?.trim()) {
    const key = parseKybDocumentKey(env.KYB_DOCUMENT_KEY);
    if (!key) throw new KybKeyError();
    return key;
  }
  if (env.NODE_ENV === 'production') throw new KybKeyError();
  return devKey();
}

export function seal(plain: Buffer, label: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(label, 'utf8'));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
}

/** Throws when the key, the label or a byte of the value is wrong. */
export function open(sealed: Buffer, label: string, key: Buffer): Buffer {
  if (sealed.length < 29 || sealed[0] !== 1) throw new Error('not a sealed value');
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(label, 'utf8'));
  decipher.setAuthTag(sealed.subarray(13, 29));
  return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]);
}
