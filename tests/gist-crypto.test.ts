import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup } from '../src/application/gist-crypto';
import type { BackupDocument } from '../src/application/types';

const backup: BackupDocument = {
  format: 'star-manager-backup',
  version: 1,
  exportedAt: '2026-12-02T00:00:00.000Z',
  projects: [
    {
      scope: {
        kind: 'pending-account',
        login: 'private-login',
        platformUserId: '123',
      },
      repository: {
        platform: 'github',
        url: 'https://github.com/private-owner/private-repository',
        owner: 'private-owner',
        name: 'private-repository',
        stableId: '456',
        platformDescription: 'private description',
        topics: ['private-topic'],
        updatedAt: null,
      },
      starState: 'api-confirmed',
      starredAt: null,
      availability: 'unknown',
      lastCheckedAt: null,
      record: {
        note: 'private note',
        explanation: 'private explanation',
        tags: ['private-tag'],
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    },
  ],
};

describe('encrypted Gist backup payloads', () => {
  it('encrypts all backup fields with fresh salt and nonce, then restores them', async () => {
    const first = await encryptBackup(backup, 'correct horse battery staple');
    const second = await encryptBackup(backup, 'correct horse battery staple');

    expect(first).toMatchObject({
      format: 'star-manager-encrypted-backup',
      version: 1,
      algorithm: 'AES-GCM',
      keyDerivation: 'PBKDF2',
      hash: 'SHA-256',
      iterations: 600_000,
    });
    expect(first.salt).not.toBe(second.salt);
    expect(first.iv).not.toBe(second.iv);
    expect(JSON.stringify(first)).not.toMatch(
      /private-login|private-owner|private-repository|private description|private note|private explanation|private-tag/,
    );
    expect(await decryptBackup(first, 'correct horse battery staple')).toEqual(
      backup,
    );
  });

  it('rejects a wrong password and authenticated ciphertext tampering', async () => {
    const envelope = await encryptBackup(
      backup,
      'correct horse battery staple',
    );
    const ciphertext = envelope.ciphertext;
    const tampered = {
      ...envelope,
      ciphertext: (ciphertext[0] === 'A' ? 'B' : 'A') + ciphertext.slice(1),
    };

    await expect(decryptBackup(envelope, 'wrong password')).rejects.toThrow(
      'backup-decrypt',
    );
    await expect(
      decryptBackup(tampered, 'correct horse battery staple'),
    ).rejects.toThrow('backup-decrypt');
  });

  it('requires explicit opt-in before accepting a plaintext backup', async () => {
    await expect(decryptBackup(backup, '')).rejects.toThrow(
      'backup-unencrypted',
    );
    await expect(decryptBackup(backup, '', true)).resolves.toEqual(backup);
  });
});
