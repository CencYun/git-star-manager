import { z } from 'zod';
import { MAX_BACKUP_BYTES, parseBackup } from './backup';
import { ApplicationError } from './validation';
import type { BackupDocument } from './types';

const PBKDF2_ITERATIONS = 600_000;
const MAX_PASSWORD_CHARACTERS = 1024;
const MAX_CIPHERTEXT_BYTES = MAX_BACKUP_BYTES + 16;
const MAX_BASE64_CIPHERTEXT_CHARACTERS =
  Math.ceil(MAX_CIPHERTEXT_BYTES / 3) * 4;
const envelopeSchema = z.strictObject({
  format: z.literal('star-manager-encrypted-backup'),
  version: z.literal(1),
  algorithm: z.literal('AES-GCM'),
  keyDerivation: z.literal('PBKDF2'),
  hash: z.literal('SHA-256'),
  iterations: z.literal(PBKDF2_ITERATIONS),
  salt: z.string().length(24),
  iv: z.string().length(16),
  ciphertext: z.string().min(24).max(MAX_BASE64_CIPHERTEXT_CHARACTERS),
});

export type EncryptedBackupEnvelope = z.infer<typeof envelopeSchema>;

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function unbase64(
  value: string,
  expectedLength?: number,
): Uint8Array<ArrayBuffer> {
  if (value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value))
    throw new ApplicationError('invalid');
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new ApplicationError('invalid');
  }
  if (expectedLength !== undefined && binary.length !== expectedLength)
    throw new ApplicationError('invalid');
  if (binary.length > MAX_CIPHERTEXT_BYTES)
    throw new ApplicationError('invalid');
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function envelopeMetadata(
  envelope: Omit<EncryptedBackupEnvelope, 'ciphertext'>,
): ArrayBuffer {
  const encoded = new TextEncoder().encode(JSON.stringify(envelope));
  const buffer = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  buffer.set(encoded);
  return buffer.buffer;
}

async function deriveKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  if (!password || password.length > MAX_PASSWORD_CHARACTERS)
    throw new ApplicationError('invalid');
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackup(
  document: BackupDocument,
  password: string,
): Promise<EncryptedBackupEnvelope> {
  return encryptBackupPayload(parseBackup(document), password);
}

export async function encryptBackupPayload(
  document: object,
  password: string,
): Promise<EncryptedBackupEnvelope> {
  const plaintext = new TextEncoder().encode(JSON.stringify(document));
  if (plaintext.byteLength > MAX_BACKUP_BYTES)
    throw new ApplicationError('invalid');
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const metadata = {
    format: 'star-manager-encrypted-backup',
    version: 1,
    algorithm: 'AES-GCM',
    keyDerivation: 'PBKDF2',
    hash: 'SHA-256',
    iterations: PBKDF2_ITERATIONS,
    salt: base64(salt),
    iv: base64(iv),
  } as const;
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: envelopeMetadata(metadata) },
    key,
    plaintext,
  );
  return { ...metadata, ciphertext: base64(new Uint8Array(ciphertext)) };
}

export async function decryptBackup(
  value: unknown,
  password: string,
  allowUnencrypted = false,
): Promise<BackupDocument> {
  if (
    value !== null &&
    typeof value === 'object' &&
    'format' in value &&
    value.format === 'star-manager-backup'
  ) {
    if (!allowUnencrypted) throw new ApplicationError('backup-unencrypted');
    return parseBackup(value);
  }

  return parseBackup(await decryptBackupPayload(value, password));
}

export async function decryptBackupPayload(
  value: unknown,
  password: string,
): Promise<unknown> {
  const parsed = envelopeSchema.safeParse(value);
  if (!parsed.success) throw new ApplicationError('invalid');
  const envelope = parsed.data;
  const salt = unbase64(envelope.salt, 16);
  const iv = unbase64(envelope.iv, 12);
  const ciphertext = unbase64(envelope.ciphertext);
  if (ciphertext.byteLength < 16) throw new ApplicationError('invalid');
  const metadata = { ...envelope, ciphertext: undefined };
  const key = await deriveKey(password, salt).catch(() => {
    throw new ApplicationError('backup-decrypt');
  });
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: envelopeMetadata(metadata) },
      key,
      ciphertext,
    );
  } catch {
    throw new ApplicationError('backup-decrypt');
  }
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(plaintext),
    );
  } catch {
    throw new ApplicationError('backup-decrypt');
  }
}
