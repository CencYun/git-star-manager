import { test as base, expect } from '@playwright/test';
import { resolve } from 'node:path';

export const test = base.extend<{ extensionId: string }>({
  context: async ({ playwright }, use) => {
    const extensionPath = resolve('dist');
    const context = await playwright.chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
      ],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).hostname;
    await use(id);
  },
});
export { expect };
