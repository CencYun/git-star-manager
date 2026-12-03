import { ApplicationError } from './validation';

export function result<T>(
  request: IDBRequest<T>,
  quotaError?: 'ai-image-quota',
): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        new ApplicationError(
          quotaError && request.error?.name === 'QuotaExceededError'
            ? quotaError
            : 'storage',
        ),
      );
  });
}
