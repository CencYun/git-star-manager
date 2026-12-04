import { aiEndpoint, validateAiProfile } from '../application/ai-chat-types';
import { platformApiOrigins, request, type AppRequest } from './messages';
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
    async send(input) {
      if (extension && input.action?.kind === 'discover') {
        const granted = await chrome.permissions
          .request({ origins: [platformApiOrigins[input.action.platform]] })
          .catch(() => false);
        if (!granted) throw new Error('discovery-permission');
      }
      return call({ type: 'ai-send', input });
    },
    saveCandidate: (input) => call({ type: 'ai-candidate-save', input }),
    candidates: {
      list: () => call({ type: 'ai-candidates' }),
      edit: (input) => call({ type: 'ai-candidate-edit', input }),
      async remove(input) {
        await call({ type: 'ai-candidate-remove', input });
      },
      preview: (input) => call({ type: 'ai-candidate-preview', input }),
      confirm: (input) => call({ type: 'ai-candidate-confirm', input }),
    },
    visualCardFields: (projectId) =>
      call({ type: 'ai-visual-fields', projectId }),
    detachedVisualCards: () => call({ type: 'ai-detached-cards' }),
    visualJob: (projectId) => call({ type: 'ai-visual-job', projectId }),
    requestVisualCard: (input) => call({ type: 'ai-visual-request', input }),
    async cancelVisualCard(requestId) {
      await call({ type: 'ai-visual-cancel', requestId });
    },
    visualCard: (projectId) => call({ type: 'ai-visual-card', projectId }),
    saveVisualCard: (projectId, image, expectedRevision) =>
      call({ type: 'ai-visual-save', projectId, image, expectedRevision }),
    async deleteVisualCard(projectId, expectedRevision) {
      await call({ type: 'ai-visual-delete', projectId, expectedRevision });
    },
    chatImage: (conversationId, turnId) =>
      call({ type: 'ai-chat-image', conversationId, turnId }),
    async saveChatImage(conversationId, turnId, image) {
      await call({ type: 'ai-chat-image-save', conversationId, turnId, image });
    },
    async deleteChatImage(conversationId, turnId) {
      await call({ type: 'ai-chat-image-delete', conversationId, turnId });
    },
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
