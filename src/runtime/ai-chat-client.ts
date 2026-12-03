import { aiEndpoint, validateAiProfile } from '../application/ai-chat-types';
import { request, type AppRequest } from './messages';
import type { ApplicationClient } from '../application/client';

export function createAiChatClient(
  extension: boolean,
): ApplicationClient['aiChat'] {
  function call<T extends Extract<AppRequest, { type: `ai-${string}` }>>(
    payload: T,
  ) {
    if (!extension) return Promise.reject(new Error('extension-only'));
    return request(payload);
  }

  async function grantAccess(endpoint: string) {
    if (!extension) throw new Error('extension-only');
    const { permission } = aiEndpoint(endpoint);
    const granted = await chrome.permissions
      .request({ origins: [permission] })
      .catch(() => false);
    if (!granted) throw new Error('permission');
  }

  return {
    grantAccess,
    targets: () => call({ type: 'ai-targets' }),
    batch: (id) => call({ type: 'ai-batch', id }),
    controlBatch: (input) => call({ type: 'ai-control-batch', input }),
    reviewBatch: (input) => call({ type: 'ai-review-batch', input }),
    verifiedLink: (projectId) => call({ type: 'ai-verified-link', projectId }),
    async openProject(projectId) {
      const url = await call({ type: 'ai-verified-link', projectId });
      await chrome.tabs.create({ url });
    },
    resolveSuggestion: (input) =>
      call({ type: 'ai-resolve-suggestion', input }),
    profiles: () => call({ type: 'ai-profiles' }),
    async saveProfile(input) {
      const { profile } = validateAiProfile(input);
      // The permission API runs before any await so it stays tied to the submit gesture.
      await grantAccess(profile.endpoint);
      return call({ type: 'ai-save-profile', input: profile });
    },
    async deleteProfile(id, revision) {
      await call({ type: 'ai-delete-profile', id, revision });
    },
    conversations: () => call({ type: 'ai-conversations' }),
    conversation: (conversationId) =>
      call({ type: 'ai-conversation', conversationId }),
    send: (input) => call({ type: 'ai-send', input }),
    async cancel(conversationId, turnId) {
      await call({ type: 'ai-cancel', conversationId, turnId });
    },
    async deleteTurn(conversationId, turnId) {
      await call({ type: 'ai-delete-turn', conversationId, turnId });
    },
    async deleteConversation(conversationId) {
      await call({ type: 'ai-delete-conversation', conversationId });
    },
    async clearHistory() {
      await call({ type: 'ai-clear-history' });
    },
  };
}
