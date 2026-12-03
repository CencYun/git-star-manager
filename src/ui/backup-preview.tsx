import type { BackupPreview } from '../application/types';
import type { TranslationKey } from './i18n';

export function BackupPreviewDetails({
  preview,
  t,
}: {
  preview: BackupPreview;
  t: Record<TranslationKey, string>;
}) {
  return (
    <>
      <p>
        {t.backupVersion}: {preview.version} · {t.backupAdded}:{' '}
        {preview.counts.added} · {t.backupMatched}: {preview.counts.matched} ·{' '}
        {t.backupAmbiguous}: {preview.counts.ambiguous}
      </p>
      <ul>
        {preview.items.map((item) => (
          <li key={item.index}>
            <strong>
              {item.repository.owner}/{item.repository.name}
            </strong>{' '}
            ·{' '}
            {item.status === 'new'
              ? t.backupNew
              : item.status === 'matched'
                ? t.backupMatched
                : t.backupAmbiguous}
            {item.reason === 'tags-limit' && (
              <p className="sm-help">{t.backupTagLimit}</p>
            )}
            {item.differences.map((difference) => (
              <p className="sm-help" key={difference.field}>
                {t[difference.field]} · {t.backupLocal}:{' '}
                {JSON.stringify(difference.local)} · {t.backupImported}:{' '}
                {JSON.stringify(difference.imported)} · {t.backupResult}:{' '}
                {JSON.stringify(difference.result)}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}
