import type { AiProtocol } from '../application/ai-chat-types';

export const en = {
  appName: 'Star Manager',
  tagline: 'A little context for every repository.',
  localOnly: 'Local on this device',
  localPrivacy: 'Your records stay in this browser. No backend, no telemetry.',
  library: 'Local library',
  projects: 'projects',
  managerTitle: 'Your repository notebook',
  managerIntro: 'Keep the reason you saved it, not just the link.',
  language: 'Language',
  theme: 'Appearance',
  system: 'System',
  light: 'Light',
  dark: 'Dark',
  loading: 'Opening your local library…',
  retry: 'Try again',
  refresh: 'Refresh records',
  openManager: 'Open manager',
  openRepository: 'Open repository (new tab)',
  newTab: 'opens in a new tab',
  emptyTitle: 'Give your next Star some context.',
  emptyBody:
    'Open a starred GitHub or Gitee repository, then use the page’s “Note” entry or this extension’s toolbar popup. Your personal records will appear here.',
  emptyAlternative:
    'Page recognition unavailable? Add a GitHub or Gitee URL below as an unverified local entry.',
  localWorkflow: 'Star on GitHub or Gitee → add your context → find it here',
  addTitle: 'Add a local entry',
  addDescription:
    'This only creates an unclaimed local record. It does not Star a repository or verify its existence or your account.',
  repositoryUrl: 'GitHub or Gitee repository URL',
  urlPlaceholder: 'https://gitee.com/owner/repository',
  add: 'Add URL',
  adding: 'Adding…',
  pendingAccount: 'Pending account',
  unclaimed: 'Unclaimed',
  scopeDescription:
    'Account ownership has not been API-verified. This record is isolated from connected platform accounts.',
  unclaimedDescription:
    'No platform account has been confirmed. This record stays in a separate unclaimed scope.',
  pageConfirmed: 'Star observed on page',
  unverified: 'Unverified local entry · Star not confirmed',
  apiPending: 'Pending API confirmation',
  apiDescription:
    'Page observations are provisional, not a complete or API-verified Star list.',
  platformDescription: 'Original platform description',
  noDescription: 'No platform description was available.',
  personalHeading: 'Your personal record',
  personalDescription:
    'Separate from platform metadata. Only you control these fields.',
  note: 'Note',
  notePlaceholder: 'What made this worth keeping?',
  explanation: 'Explanation',
  explanationPlaceholder: 'Use cases, ideas, or things to remember…',
  tags: 'Tags',
  tagsPlaceholder: 'tools, read-later',
  tagsHelp:
    'Separate up to 50 tags with commas or new lines (80 characters each). Case and surrounding spaces are normalized when saved; similar tags are not merged.',
  save: 'Save record',
  saving: 'Saving…',
  saved: 'Saved locally',
  unsaved: 'Unsaved changes',
  unchanged: 'All changes saved',
  clear: 'Clear personal fields',
  clearing: 'Clearing…',
  clearConfirm:
    'Clear this record’s note, explanation, and all tags? Repository metadata will stay. Any unsaved edits will also be discarded.',
  discardConfirm: 'You have unsaved changes. Discard them and continue?',
  discard: 'Discard changes',
  updated: 'Updated',
  notSavedYet: 'No personal content saved yet',
  conflict:
    'This record changed in another window. Your draft is kept. Refresh the saved version, compare it, then explicitly keep your draft or load the saved version.',
  refreshConflict: 'Refresh saved version',
  savedVersion: 'Latest saved version',
  keepDraft: 'Keep my draft for next save',
  loadSaved: 'Load saved version',
  conflictHelp:
    'Choosing your draft updates its base revision; your next save will replace the displayed personal fields.',
  noTags: 'No tags',
  blank: 'Empty',
  storageError:
    'Local storage could not be accessed. Your unsaved edits are kept here. Try again.',
  invalidError:
    'The input is invalid. Use a full HTTPS GitHub or Gitee repository URL and check the field lengths.',
  forbiddenError:
    'This action is not allowed in the current context. Open the manager to continue.',
  extensionOnlyError:
    'This action requires the installed extension. In browser development, use the local manager to add a repository URL.',
  unknownError:
    'Something went wrong. Your unsaved edits are kept here. Try again.',
  closeEditor: 'Close editor',
  editNote: 'Edit repository note',
  pageFallback: 'Repository unclear — open manager',
  confirmTitle: 'Confirm this action',
  cancel: 'Cancel',
  continue: 'Continue',
  popupTitle: 'Repository shortcuts',
  popupHint: 'Save before closing the popup, or continue in the manager.',
  unsupported:
    'This tab is not a supported GitHub or Gitee repository page. Open a starred repository on either platform to add a note.',
  notStarred:
    'This repository has not been confirmed as starred. Star it on its platform, then reopen this popup.',
  unrecognized:
    'The repository or Star state could not be safely recognized. The platform is unchanged. You can add an unverified URL in the manager.',
  missingProject:
    'This project is not in your local library. Open the manager to choose a known project; no record was created.',
  noSelection: 'Select a project to view your personal record.',
  editorTitle: 'Repository record',
  preferencesError: 'Preferences could not be saved. Try again.',
  busy: 'An operation is in progress. Wait for it to finish before leaving.',
  devMode: 'Browser development · local data only',
  skipToContent: 'Skip to main content',
  refreshKept: 'Records refreshed. Your draft is unchanged.',
  pendingEditsWarning: 'Unsaved edits are not yet stored. Save before leaving.',
  github: 'GitHub',
  gitee: 'Gitee',
  starCancelled: 'Star cancelled · personal record retained',
  libraryFilter: 'Library filter',
  filterActive: 'Active · hide cancelled Stars',
  filterCancelled: 'Cancelled Stars',
  filterAll: 'All records',
  noFilterMatches: 'No records match this filter.',
  hiddenSelectedProject:
    'This open record is hidden by the current filter. Your draft is kept.',
  scheduleTitle: 'Scheduled sync',
  scheduleHelp:
    'Off by default. When enabled, connected accounts sync in the background. Suggested interval: 30 minutes (1–1440). Opening the manager also checks for updates; the popup never waits for sync.',
  scheduleEnabled: 'Background sync',
  scheduleOff: 'Off',
  scheduleOn: 'Enabled',
  scheduleInterval: 'Sync interval (minutes)',
  scheduleSave: 'Save sync schedule',
  scheduleStatus: 'Schedule status',
  scheduleDisabled: 'Scheduled sync is disabled.',
  scheduleNext: 'Next scheduled check',
  scheduleWaiting: 'Enabled · waiting for the next scheduled check.',
  scheduleInvalid: 'Enter a whole number of minutes from 1 to 1440.',
  syncRecoverable:
    'Sync interrupted or worker lease expired · resume with Sync now; saved data is retained',
  repositoryStatus: 'Repository status',
  availabilityNormal: 'Repository accessible · recently confirmed',
  availabilityUnknown:
    'Availability unknown or stale · this does not confirm a cancelled Star',
  availabilityInaccessible:
    'Repository unavailable · the platform cannot distinguish deletion from missing access; personal records are retained',
  metadataLastChecked: 'Last checked',
  metadataPreviousUrls: 'Previous repository URLs',
  matchTitle: 'Match or claim a record',
  matchSource: 'Source record',
  matchTarget: 'API-confirmed target record',
  matchChoose: 'Choose a target explicitly',
  matchConfirm:
    'Confirm these two identities refer to the same repository and merge their personal records? Conflicting personal fields keep both records unchanged. Names alone are not proof of identity.',
  pageEnhancements: 'Page notes',
  pageEnhancementsHelp:
    'Show note shortcuts on repository and Star list pages. Gitee is off until you enable it and grant access. Turning either platform off keeps all local records.',
  enablePageNotes: 'Enable page notes',
  disablePageNotes: 'Disable page notes',
  pageNotesEnabled: 'Enabled',
  pageNotesDisabled: 'Off',
  changingPageNotes: 'Updating page notes…',
  pagePermissionDenied: 'Permission was not granted; page notes remain off.',
  currentRepository: 'Current repository',
  recentlyModified: 'Recently modified personal records',
  recentlyStarred: 'Recently starred · known times only',
  noRecentRecords: 'No personal records have been saved yet.',
  noKnownStars:
    'No confirmed Star times are available. Unknown times are not estimated.',
  syncStatus: 'Sync status',
  syncNotConnected:
    'No accounts connected · records are local only. Platform sync is not available.',
  accountsTitle: 'Platform accounts',
  accountsHelp:
    'Connect each GitHub or Gitee account separately. Tokens stay in protected extension storage and are never sent to page scripts, exports, or logs.',
  tokenPlaceholder: 'Paste a local access token',
  connect: 'Connect account',
  connecting: 'Connecting…',
  connected: 'Connected',
  disconnected: 'Disconnected',
  syncNow: 'Sync now',
  syncing: 'Syncing…',
  disconnect: 'Disconnect',
  deleteAccountData: 'Delete local account data',
  deleteAccountDataConfirm:
    'Delete this account’s local Star projects and management records? Disconnecting alone keeps them. If Gist sync includes this account, the removal will sync to other devices.',
  accountSyncComplete: 'Complete',
  accountSyncIncomplete: 'Result may be incomplete',
  accountSyncError: 'Sync failed; last successful data is retained',
  accountSyncUnsupported:
    'Official Star listing is unavailable for this platform',
  accountReadCount: 'read',
  apiConfirmed: 'API-confirmed Star',
  permissionRequired: 'Platform API access was not granted.',
  accountSyncIdle: 'Not synced',
  accountSyncPage: 'Page',
  accountLastSuccessful: 'Last successful sync',
  syncErrorNetwork: 'Network error',
  syncErrorRateLimited: 'Rate limited',
  syncErrorUnauthorized: 'Token expired or invalid',
  syncErrorPermission: 'Token lacks permission',
  syncErrorInvalidResponse: 'Invalid platform response',
  syncErrorConflict: 'Repository identity conflict; records were retained',
  syncErrorUnsupported: 'This platform does not provide a Star-list API',
  connectAccountFirst: 'Connect a matching platform account before claiming.',
  claimAccount: 'Claim this record for a connected account',
  claim: 'Claim record',
  claiming: 'Claiming…',
  claimHelp:
    'Choose an API-confirmed target on the same platform and account. Compare both URLs, repository IDs and personal fields, then explicitly confirm. No records are merged by name; known different repository IDs cannot be matched.',
  platformAccount: 'Platform account',
  accountScopeDescription:
    'This repository was confirmed by the connected platform account. Its personal record stays scoped to that account.',
  metadataStableId: 'Platform repository ID',
  metadataTopics: 'Topics',
  metadataStarredAt: 'Starred at',
  metadataUpdatedAt: 'Platform updated at',
  metadataUrl: 'Canonical repository URL',
  unknownValue: 'Unknown',
  noTopics: 'No topics reported',
  claimWaitSync:
    'Sync this account and confirm the same repository before claiming.',
  githubTokenHelp:
    'Use a fine-grained token with only Starring: read for Stars. Repository status checks also use read-only Metadata access for the repositories you select, including private ones. A classic token without extra scopes can read public Stars. No write permission is needed. No GitHub OAuth client is configured.',
  giteeTokenHelp:
    'A user_info-only token confirms Gitee identity. Official Star-list endpoints were retired on 2025-07-03, so Gitee Stars cannot be imported.',
  claimConflict:
    'The local record conflicts with the confirmed account record. Neither record was changed.',
  claimUnconfirmed:
    'This account has not confirmed the same Star repository. The local record was retained.',
  searchInvalid:
    'The local search URL is invalid. Search conditions were rejected; choose valid fields and try again.',
  searchLocalStars: 'Search local Stars',
  search: 'Search',
  searchPlaceholder: 'Search names, notes, topics, or tags',
  localSearch: 'Local search',
  quickLocalSearch: 'Quick local search',
  searchText: 'Text',
  searchAny: 'Any',
  searchYes: 'Yes',
  searchNo: 'No',
  searchNone: 'None',
  searchFields: 'Search fields',
  searchScope:
    'Local scope: repository name, owner, path, platform description, Topics, notes, explanations, and tags. README, code, Issues, Releases, and AI or network search are excluded.',
  searchFieldName: 'Name',
  searchFieldOwner: 'Owner',
  searchFieldPath: 'Repository path',
  searchFieldPlatformDescription: 'Platform description',
  searchFieldTopics: 'Topics',
  searchFieldNote: 'Note',
  searchFieldExplanation: 'Explanation',
  searchFieldTags: 'Tags',
  platform: 'Platform',
  filterTags: 'Filter tags',
  hasNote: 'Has note',
  hasExplanation: 'Has explanation',
  availability: 'Availability',
  sortResults: 'Sort results',
  searchAvailabilityAvailable: 'Available',
  searchAvailabilityUnknown: 'Unknown',
  searchAvailabilityInaccessible: 'Inaccessible',
  searchSortStarred: 'Starred (newest)',
  searchSortModified: 'Modified (newest)',
  searchSortUpdated: 'Updated (newest)',
  searchSortName: 'Name (A–Z)',
  searching: 'Searching local records…',
  searchCount: '{count} matching projects',
  searchConditions: 'Conditions',
  searchCoverage: 'Searchable fields',
  searchSources: 'Sources',
  searchSourceComplete: 'Complete',
  searchSourceNotSynced: 'Not synced',
  searchIncomplete: 'Search may be incomplete',
  searchComplete: 'Search coverage is complete',
  searchSyncedAt: 'Last synced',
  searchNoSources: 'No platform or account source is available.',
  searchResults: 'Search results',
  openFullResults: 'Open full results',
  searchQuickLimit:
    'Showing up to 5 matches. Open full results for all matches.',
  searchNoMatches: 'No local Stars match these conditions.',
  filterUnconfirmed: 'Unconfirmed Star',
  backupTitle: 'JSON backup and restore',
  backupHelp:
    'Export selected account scopes or preview a versioned backup before importing. Imported platform snapshots are historical; access status returns to unknown. Credentials, images, and chat are excluded.',
  backupScopes: 'Backup scopes',
  backupNoScopes: 'No project scopes are available to export.',
  backupExport: 'Export selected scopes',
  backupExportDone: 'Backup downloaded.',
  backupChooseFile: 'Choose backup JSON',
  backupStrategy: 'Conflict handling',
  backupKeepLocal: 'Keep local values',
  backupUseImport: 'Use imported values',
  backupMergeFields: 'Merge fields',
  backupPreview: 'Import preview',
  backupVersion: 'Format version',
  backupAdded: 'new',
  backupUpdated: 'updated',
  backupMatched: 'matched',
  backupAmbiguous: 'ambiguous · not imported',
  backupNew: 'new · will be added',
  backupTagLimit: 'This merge exceeds the 50-tag limit and will be skipped.',
  backupLocal: 'Local',
  backupImported: 'Imported',
  backupResult: 'Result',
  backupConfirmImport: 'Confirm import',
  backupImportConfirm:
    'Apply the displayed merge to local records? Ambiguous identities and over-limit tag merges will be skipped.',
  backupImportDone: 'Import complete',
  backupInvalid:
    'This file is invalid, unsupported, or too large. Local records were not changed.',
  gistBackupTitle: 'Optional GitHub Gist backup',
  gistSyncTitle: 'Automatic Gist sync',
  gistSyncHelp:
    'Choose the data to sync to an encrypted Secret Gist. On a new device, preview the backup to find its data range.',
  gistSyncSessionHelp:
    'The backup password stays in this browser session. Lock sync here or close the browser to clear it.',
  gistSyncEnable: 'Enable automatic sync',
  gistSyncDisable: 'Turn off automatic sync',
  gistSyncUpdateRange: 'Apply range to automatic sync',
  gistSyncRangeHelp:
    'Range edits take effect after you apply them. Previously backed up versions stay in the Gist.',
  gistSyncUnlock: 'Unlock automatic sync',
  gistSyncLock: 'Lock automatic sync',
  gistSyncRun: 'Sync now',
  gistSyncDisabled: 'Automatic sync is off',
  gistSyncLocked: 'Backup password locked',
  gistSyncPending: 'Changes pending',
  gistSyncRunning: 'Syncing…',
  gistSyncSuccess: 'Sync up to date',
  gistSyncFailed: 'Sync failed',
  gistSyncBaseError:
    'Automatic sync needs the original encrypted Secret Gist backup. Select an encrypted backup or create a separate one.',
  gistSyncActiveError:
    'This Gist contains a sync baseline. Create a separate Gist for a new manual backup.',
  gistSyncIdentityError:
    'A repository URL matches multiple identities. Review those records in the manager. Other records can still sync.',
  gistSyncConflicts: 'Sync conflicts',
  gistSyncConflictsHelp:
    'Compare the versions below and choose what each device should keep. Other fields can continue syncing.',
  gistSyncNoConflicts: 'No unresolved sync conflicts.',
  gistSyncRestoreConflicts:
    'This backup has unresolved sync conflicts. Enable and unlock sync for this Gist to review the versions before restoring.',
  gistSyncLocalVersion: 'This device',
  gistSyncRemoteVersion: 'Cloud version',
  gistSyncEmptyVersion: 'Cleared',
  gistSyncRecord: 'Project record',
  gistSyncKeepRecord: 'Keep the record and its edits',
  gistSyncRemoveRecord: 'Remove the record',
  gistSyncConfirmChoice: 'Confirm selected version',
  gistSyncResolved: 'Version confirmed. The choice is queued for sync.',
  gistSyncResolutionConfirm:
    'Keep this version and sync your choice to the other devices?',
  gistSyncChoiceStale:
    'The local record or its versions changed. Sync and review the updated versions before confirming.',
  gistSyncBackToManager: 'Back to management',
  gistBackupHelp:
    'Use a dedicated GitHub token with the gist scope; this is separate from platform-account connections and does not require connecting Gitee. Forgotten passphrases cannot be recovered.',
  gistTokenPlaceholder: 'Personal access token with gist scope',
  gistAuthorize: 'Authorize Gist',
  gistAuthorizing: 'Authorizing Gist…',
  gistIdentity: 'Gist authorization identity',
  gistNotAuthorized: 'Not authorized',
  gistDisconnect: 'Remove Gist authorization',
  gistDisconnectConfirm:
    'Remove the saved Gist token? This does not delete the remote Gist or revoke the token at GitHub.',
  gistDisconnectDone:
    'Gist token removed from this browser. Remote Gists and platform accounts are unchanged.',
  gistList: 'List my Gists',
  gistSelect: 'Backup target Gist',
  gistNoGists: 'No manageable Gists found.',
  gistNoTarget: 'No target selected',
  gistScopeUnknown: 'Encrypted backup scope is hidden until restore preview.',
  gistPassphraseRequired: 'Enter the backup passphrase first.',
  gistPublic: 'Public Gist',
  gistSecret: 'Secret Gist · anyone with its URL can read',
  gistBackupScopes: 'Gist backup data range',
  gistGiteeLocal: 'Gitee data stays local unless its scope is selected.',
  gistScopesEmpty: 'Select at least one data range.',
  gistLastSuccess: 'Last successful backup',
  gistNeverBackedUp: 'No successful backup from this browser yet.',
  gistBackup: 'Back up to selected Gist',
  gistCreateSeparate: 'Create separate Gist backup',
  gistBackupDone: 'Gist backup uploaded.',
  gistPassphrase: 'Independent backup passphrase',
  gistPassphraseHelp:
    'Required for the default encrypted backup. It is never stored; use the same passphrase on the recovery device.',
  gistDownload: 'Download current Gist backup content',
  gistDownloadDone: 'Gist backup content downloaded.',
  gistRawPermissionHelp:
    'This Gist backup exceeds GitHub’s inline file response. Allow access to gist.githubusercontent.com, then retry.',
  gistRawPermission: 'Allow access to the full backup file',
  gistRawPermissionGranted: 'Access granted. Retry restore or download.',
  gistRestore: 'Preview Gist restore',
  gistRestoreScopes: 'Included platform accounts',
  gistPlainOption: 'Advanced: allow an unencrypted Secret Gist backup',
  gistPlainDisclosure:
    'Anyone with the URL can read unencrypted data. Secret Gists are not private or access-controlled; public Gists may be discoverable. Encryption stays on by default.',
  gistPlainConfirm:
    'Upload unencrypted management data to this Secret Gist? Anyone with its URL can read it.',
  gistPlainRestricted: 'Unencrypted backup is allowed only for Secret Gists.',
  gistDelete: 'Delete remote Gist',
  gistDeleteConfirm: 'Delete this entire remote Gist?',
  gistDeleteImpact:
    'All files in the Gist will be deleted. Local records and platform accounts remain unchanged.',
  gistDeleteDone:
    'Remote Gist deleted; local records and platform accounts are unchanged.',
  gistBackupDecryptError:
    'Wrong passphrase or authentication failed. No local records were changed.',
  gistBackupUnencryptedError:
    'This backup is unencrypted. Enable the advanced option only for a trusted Secret Gist; plaintext from public Gists is rejected.',
  gistTooLarge:
    'Gist backup exceeds the 9 MiB file limit; select fewer scopes.',
  gistNotFound: 'The selected Gist or backup file was not found.',
  aiChatTitle: 'AI chat',
  aiIntro:
    'Get text advice on organizing starred projects. The assistant works from the text you send.',
  aiSidebar: 'Profiles and local history',
  aiProfiles: 'AI profiles',
  aiActiveProfile: 'Active AI profile',
  aiChooseProfile: 'Choose a profile',
  aiNewProfile: 'New profile',
  aiEditProfile: 'Edit profile',
  aiDeleteProfile: 'Delete profile',
  aiDeleteProfileConfirm:
    'Remove this profile and its saved API key from this browser?',
  aiProfileSaved: 'Saved AI profile.',
  aiProfileDeleted: 'Deleted AI profile.',
  aiDiscardProfile: 'Discard the changes to this profile?',
  aiDiscardDraft: 'Discard the unsent message?',
  aiProfileName: 'Profile name',
  aiProtocol: 'Protocol',
  aiOpenAiChat: 'OpenAI Chat',
  aiOpenAiResponses: 'OpenAI Responses',
  aiAnthropicMessages: 'Anthropic Messages',
  aiEndpoint: 'API endpoint',
  aiEndpointHelp:
    'Enter the full POST endpoint for this protocol. Put the API key in its own field.',
  aiHttpWarning:
    'I understand HTTP is unencrypted and trust this local or private-network endpoint.',
  aiHttpTarget:
    'This HTTP connection sends your message and any API key without transport encryption.',
  aiModel: 'Model ID',
  aiApiKey: 'API key',
  aiKeyHelp:
    'Enter the model service key. Leave this blank if the service needs no key.',
  aiKeyStored: 'A key is saved in this browser. Enter a new key to replace it.',
  aiRemoveKey: 'Remove saved API key',
  aiStreamingCapability: 'This model supports streaming text',
  aiStreaming: 'Streaming',
  aiNonStreaming: 'Non-streaming',
  aiSaveProfile: 'Save profile',
  aiSavingProfile: 'Saving profile…',
  aiHistory: 'Local history',
  aiUntitledConversation: 'Conversation without a reply',
  aiNewConversation: 'New conversation',
  aiNoHistory: 'No saved conversations yet.',
  aiClearHistory: 'Clear history',
  aiClearHistoryConfirm:
    'Permanently clear all AI conversation history from this browser?',
  aiDeleteConversation: 'Delete conversation',
  aiDeleteConversationConfirm:
    'Permanently delete this conversation from the browser?',
  aiDeleteTurn: 'Delete turn',
  aiDeleteTurnConfirm: 'Delete this question and its reply from local history?',
  aiHistoryDeleted: 'Local history removed.',
  aiConversation: 'Conversation',
  aiRequestTarget: 'Request target',
  aiSelectBeforeSend: 'Select a profile to choose where your message will go.',
  aiPrivacy:
    'The extension sends requests directly to this endpoint and saves its history in this browser. The provider may retain the content you send under its own policy.',
  aiContextHelp:
    'Sending includes this message and recent completed turns for the same saved profile version. Enter API keys in the profile form only.',
  aiMessage: 'Message',
  aiSend: 'Send',
  aiCancelRequest: 'Cancel request',
  aiYou: 'You',
  aiAssistant: 'Assistant',
  aiRunning: 'Waiting for the model…',
  aiSucceeded: 'Completed',
  aiFailed: 'Request failed.',
  aiCancelled: 'Request cancelled.',
  aiInterrupted: 'Request interrupted.',
  aiInterruptedHelp:
    'Any received text is in local history. To try again, send a new message.',
  aiGrantAccess: 'Allow access to this target',
  aiPermissionGranted:
    'Target access granted. Send the message again when ready.',
  aiEndpointError:
    'Enter a valid HTTPS endpoint, or use HTTP with a local or private-network address. Use a URL without credentials, a query, or a fragment.',
  aiHttpConfirmationError:
    'Confirm the local or private-network HTTP exception before saving.',
  aiKeyTargetError:
    'Changing the endpoint or protocol requires entering a key for the new target or removing the saved key.',
  aiSecretError:
    'Remove the saved key or token from the message or conversation before sending.',
  aiBusyError:
    'A request is still running. Cancel it or wait for it to finish.',
  aiRedirectError:
    'The endpoint returned a redirect. Verify the service and enter its final HTTPS or trusted local address.',
  aiTruncatedError:
    'The stream ended before the protocol reported completion. Check the connection or try non-streaming mode.',
  aiCapabilityError:
    'Check the endpoint, model ID, and protocol. If the model provides non-streaming text only, turn off streaming in the profile.',
  aiTimeoutError:
    'The model did not respond in time. Check the endpoint and service load, then try again.',
  aiIncompleteError:
    'The provider or the extension stopped before the reply finished. Try a shorter request or a model with more output capacity.',
  aiProviderError:
    'The service reported a failure. Check its status and the profile, then try again.',
  aiPermissionError:
    'Allow access to the displayed target in the extension, then try again.',
  aiUnauthorizedError:
    'The service rejected authentication. Check the API key and its access to this model.',
  aiInvalidResponseError:
    'The response format did not match the selected protocol. Check the endpoint and the streaming setting.',
  aiNetworkError:
    'Could not reach the model service. Check its address, certificate, and your network connection.',
  aiRateLimitError:
    'The model service is busy or has reached its quota. Check the quota or try again later.',
  aiConflictError:
    'The profile or conversation changed in another tab. Check the displayed target and try again.',
  aiNotFoundError:
    'The profile or conversation is unavailable. Choose an item from the current list.',
  aiInvalidError:
    'Check the profile fields or message length. An API key must use printable ASCII without spaces.',
} as const;

const zh: Record<keyof typeof en, string> = {
  appName: 'Star 管理器',
  tagline: '为每个仓库，留下值得记住的上下文。',
  localOnly: '仅保存在此设备',
  localPrivacy: '记录保存在此浏览器，无自建后端、无遥测。',
  library: '本地项目库',
  projects: '个项目',
  managerTitle: '你的仓库笔记本',
  managerIntro: '记住收藏的原因，而不只是一个链接。',
  language: '语言',
  theme: '外观',
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
  loading: '正在打开本地项目库…',
  retry: '重试',
  refresh: '刷新记录',
  openManager: '打开管理页',
  openRepository: '打开仓库（新标签页）',
  newTab: '在新标签页打开',
  emptyTitle: '为下一次 Star 留下些上下文。',
  emptyBody:
    '打开已 Star 的 GitHub 或 Gitee 仓库，使用网页上的“备注”入口或扩展工具栏弹窗。你的个人记录将在这里呈现。',
  emptyAlternative:
    '网页无法识别？可在下方添加 GitHub 或 Gitee URL，建立未经验证的本地记录。',
  localWorkflow: '在 GitHub 或 Gitee Star → 记录个人理解 → 在这里管理',
  addTitle: '添加本地记录',
  addDescription:
    '仅创建待认领的本地记录，不会执行 Star，也不验证仓库是否存在或账号归属。',
  repositoryUrl: 'GitHub 或 Gitee 仓库 URL',
  urlPlaceholder: 'https://gitee.com/owner/repository',
  add: '添加 URL',
  adding: '正在添加…',
  pendingAccount: '账号待确认',
  unclaimed: '待认领',
  scopeDescription:
    '账号归属尚未经过 API 验证，此记录与已连接的平台账号隔离保存。',
  unclaimedDescription: '尚未确认平台账号，此记录保存在独立的待认领区域。',
  pageConfirmed: '网页已观察到 Star',
  unverified: '未经验证的本地记录 · Star 未确认',
  apiPending: '待 API 确认',
  apiDescription: '网页观察仅为临时状态，不代表完整或经 API 验证的 Star 列表。',
  platformDescription: '平台原始描述',
  noDescription: '暂无平台描述。',
  personalHeading: '你的个人管理记录',
  personalDescription: '独立于平台元数据，仅由你维护。',
  note: '备注',
  notePlaceholder: '为什么值得收藏？',
  explanation: '说明',
  explanationPlaceholder: '用途、适用场景，或值得记住的想法…',
  tags: '标签',
  tagsPlaceholder: '工具, 稍后阅读',
  tagsHelp:
    '用逗号或换行分隔，最多 50 个标签，每个不超过 80 字符。保存时统一大小写并去除首尾空白，不会合并近义标签。',
  save: '保存记录',
  saving: '正在保存…',
  saved: '已保存到本地',
  unsaved: '有未保存的修改',
  unchanged: '所有修改已保存',
  clear: '清除个人字段',
  clearing: '正在清除…',
  clearConfirm:
    '确定清除此记录的备注、说明和全部标签？仓库元数据将保留，未保存的修改也将丢弃。',
  discardConfirm: '还有未保存的修改，确定丢弃并继续吗？',
  discard: '丢弃修改',
  updated: '更新于',
  notSavedYet: '尚未保存个人内容',
  conflict:
    '此记录已在其他窗口修改。你的草稿仍被保留。请刷新已保存版本并比较，再明确选择保留草稿或载入已保存版本。',
  refreshConflict: '刷新已保存版本',
  savedVersion: '最新已保存版本',
  keepDraft: '保留草稿用于下次保存',
  loadSaved: '载入已保存版本',
  conflictHelp:
    '保留草稿将更新它的基础版本；下次保存会替换此处展示的个人字段。',
  noTags: '无标签',
  blank: '空',
  storageError: '无法访问本地存储。未保存的修改仍保留在当前界面，请重试。',
  invalidError:
    '输入无效，请使用完整的 HTTPS GitHub 或 Gitee 仓库 URL，并检查字段长度。',
  forbiddenError: '当前环境不允许此操作，请打开管理页继续。',
  extensionOnlyError:
    '此操作需要已安装的扩展。浏览器开发模式下，请在本地管理页添加仓库 URL。',
  unknownError: '出现问题，未保存的修改仍保留在当前界面，请重试。',
  closeEditor: '关闭编辑器',
  editNote: '编辑此仓库备注',
  pageFallback: '无法确认此仓库，请在管理器中查看',
  confirmTitle: '确认此操作',
  cancel: '取消',
  continue: '继续',
  popupTitle: '仓库快捷入口',
  popupHint: '请先保存再关闭弹窗，或前往管理页继续。',
  unsupported:
    '当前标签页不是支持的 GitHub 或 Gitee 仓库页。请打开任一平台已 Star 的仓库，再添加备注。',
  notStarred: '尚未确认此仓库已 Star。请先在所属平台 Star，再重新打开弹窗。',
  unrecognized:
    '无法安全识别仓库或 Star 状态，未修改平台页面。你可以在管理页手动添加未经验证的 URL。',
  missingProject:
    '本地项目库中没有此项目。请打开管理页选择已知项目；此操作未创建任何记录。',
  noSelection: '选择一个项目，查看个人管理记录。',
  editorTitle: '仓库管理记录',
  preferencesError: '无法保存偏好设置，请重试。',
  busy: '操作正在进行，请等待完成后再离开。',
  devMode: '浏览器开发模式 · 仅使用本地数据',
  skipToContent: '跳至主要内容',
  refreshKept: '记录已刷新，你的草稿未变。',
  pendingEditsWarning: '修改尚未保存，离开前请先保存。',
  github: 'GitHub',
  gitee: 'Gitee',
  starCancelled: '已取消 Star · 个人记录已保留',
  libraryFilter: '项目库筛选',
  filterActive: '当前记录 · 隐藏已取消 Star',
  filterCancelled: '已取消 Star',
  filterAll: '全部记录',
  noFilterMatches: '此筛选下暂无记录。',
  hiddenSelectedProject: '当前记录不在此筛选中，仍保留已打开的详情和草稿。',
  scheduleTitle: '定时同步',
  scheduleHelp:
    '默认关闭。启用后在后台同步已连接账号，建议周期 30 分钟（可设 1–1440 分钟）。打开管理页也会检查更新；弹窗不会等待同步。',
  scheduleEnabled: '后台同步',
  scheduleOff: '关闭',
  scheduleOn: '启用',
  scheduleInterval: '同步周期（分钟）',
  scheduleSave: '保存同步计划',
  scheduleStatus: '计划状态',
  scheduleDisabled: '定时同步已关闭。',
  scheduleNext: '下次计划检查',
  scheduleWaiting: '已启用 · 等待下次计划检查。',
  scheduleInvalid: '请输入 1 至 1440 之间的整数分钟数。',
  syncRecoverable:
    '同步已中断或后台租约已过期 · 可点击立即同步恢复；已保存数据仍保留',
  repositoryStatus: '仓库状态',
  availabilityNormal: '仓库可访问 · 近期已确认',
  availabilityUnknown: '可访问性未知或已过期 · 不代表已取消 Star',
  availabilityInaccessible:
    '仓库不可访问 · 平台无法区分仓库删除与无权访问；个人记录仍保留',
  metadataLastChecked: '上次检查',
  metadataPreviousUrls: '仓库历史地址',
  matchTitle: '人工匹配或认领记录',
  matchSource: '来源记录',
  matchTarget: 'API 已确认的目标记录',
  matchChoose: '请明确选择目标记录',
  matchConfirm:
    '确认这两个身份属于同一仓库并合并个人记录？个人字段冲突时双方记录均保持不变。仅凭同名不能确认身份。',
  pageEnhancements: '网页备注',
  pageEnhancementsHelp:
    '在仓库页和 Star 列表页显示备注快捷入口。Gitee 默认关闭，需主动启用并授予访问权限。关闭任一平台的网页备注都不会删除本地记录。',
  enablePageNotes: '启用网页备注',
  disablePageNotes: '关闭网页备注',
  pageNotesEnabled: '已启用',
  pageNotesDisabled: '已关闭',
  changingPageNotes: '正在更新网页备注…',
  pagePermissionDenied: '未获得访问权限，网页备注仍保持关闭。',
  currentRepository: '当前仓库',
  recentlyModified: '最近修改的个人记录',
  recentlyStarred: '最近 Star · 仅含已知时间',
  noRecentRecords: '尚未保存个人记录。',
  noKnownStars: '暂无已确认的 Star 时间，不会推测未知时间。',
  syncStatus: '同步状态',
  syncNotConnected: '尚未连接账号 · 记录仅保存在本地，平台同步尚不可用。',
  accountsTitle: '平台账号',
  accountsHelp:
    'GitHub 和 Gitee 账号分别连接。Token 保存在受保护的扩展存储中，不会发送给页面脚本、导出文件或日志。',
  tokenPlaceholder: '粘贴本地访问 Token',
  connect: '连接账号',
  connecting: '正在连接…',
  connected: '已连接',
  disconnected: '已断开',
  syncNow: '立即同步',
  syncing: '正在同步…',
  disconnect: '断开连接',
  deleteAccountData: '删除该账号本地数据',
  deleteAccountDataConfirm:
    '确定删除该账号的本地 Star 项目和管理记录？仅断开连接会保留记录。如果 Gist 同步包含此账号，删除会同步到其他设备。',
  accountSyncComplete: '已完成',
  accountSyncIncomplete: '结果可能不完整',
  accountSyncError: '同步失败，已保留最后成功数据',
  accountSyncUnsupported: '该平台官方不提供 Star 列表能力',
  accountReadCount: '已读取',
  apiConfirmed: 'API 已确认 Star',
  permissionRequired: '未授予平台 API 访问权限。',
  accountSyncIdle: '尚未同步',
  accountSyncPage: '页',
  accountLastSuccessful: '上次成功同步',
  syncErrorNetwork: '网络错误',
  syncErrorRateLimited: '请求受限',
  syncErrorUnauthorized: 'Token 已失效或无效',
  syncErrorPermission: 'Token 权限不足',
  syncErrorInvalidResponse: '平台响应无效',
  syncErrorConflict: '仓库身份冲突，已有记录已保留',
  syncErrorUnsupported: '此平台未提供 Star 列表 API',
  connectAccountFirst: '请先连接相同平台的账号，再认领记录。',
  claimAccount: '将此记录认领到已连接账号',
  claim: '认领记录',
  claiming: '正在认领…',
  claimHelp:
    '请选择相同平台及账号下经 API 确认的目标，对照双方 URL、仓库 ID 和个人字段后明确确认。不会按名称自动合并，也不能匹配已知不同的仓库 ID。',
  platformAccount: '平台账号',
  accountScopeDescription:
    '此仓库已由已连接的平台账号确认。个人管理记录仍独立归属于该账号。',
  metadataStableId: '平台仓库 ID',
  metadataTopics: 'Topics',
  metadataStarredAt: 'Star 时间',
  metadataUpdatedAt: '平台更新时间',
  metadataUrl: '规范仓库 URL',
  unknownValue: '未知',
  noTopics: '平台未报告 Topics',
  claimWaitSync: '请先同步该账号，并确认同一仓库后再认领。',
  githubTokenHelp:
    '读取 Star 建议使用仅含 Starring: read 权限的 Fine-grained Token；仓库状态检查还会使用你所选仓库（包括私有仓库）的只读 Metadata 权限。Classic Token 不额外申请 scope 时可读取公开 Star。不需要写入权限。扩展未配置 GitHub OAuth 客户端。',
  giteeTokenHelp:
    '仅需 user_info 权限的 Token 即可确认 Gitee 身份。官方 Star 列表接口已于 2025-07-03 停用，因此不能导入 Gitee Star。',
  claimConflict: '本地记录与账号已确认的仓库记录冲突，双方记录均未修改。',
  claimUnconfirmed: '该账号尚未确认相同的 Star 仓库，本地记录已保留。',
  searchInvalid: '本地搜索链接无效，搜索条件已拒绝。请选择有效字段后重试。',
  searchLocalStars: '搜索本地 Star',
  search: '搜索',
  searchPlaceholder: '搜索名称、备注、Topics 或标签',
  localSearch: '本地搜索',
  quickLocalSearch: '快速本地搜索',
  searchText: '文本',
  searchAny: '不限',
  searchYes: '有',
  searchNo: '无',
  searchNone: '无',
  searchFields: '搜索字段',
  searchScope:
    '本地范围：仓库名称、Owner、路径、平台描述、Topics、备注、说明和标签。不包含 README、代码、Issue、Release，也不使用 AI 或网络搜索。',
  searchFieldName: '名称',
  searchFieldOwner: 'Owner',
  searchFieldPath: '仓库路径',
  searchFieldPlatformDescription: '平台描述',
  searchFieldTopics: 'Topics',
  searchFieldNote: '备注',
  searchFieldExplanation: '说明',
  searchFieldTags: '标签',
  platform: '平台',
  filterTags: '筛选标签',
  hasNote: '有备注',
  hasExplanation: '有说明',
  availability: '可访问状态',
  sortResults: '结果排序',
  searchAvailabilityAvailable: '可访问',
  searchAvailabilityUnknown: '未知',
  searchAvailabilityInaccessible: '不可访问',
  searchSortStarred: '最近 Star',
  searchSortModified: '最近修改',
  searchSortUpdated: '最近更新',
  searchSortName: '名称（A–Z）',
  searching: '正在搜索本地记录…',
  searchCount: '{count} 个匹配项目',
  searchConditions: '条件',
  searchCoverage: '可搜索字段',
  searchSources: '来源',
  searchSourceComplete: '已完成',
  searchSourceNotSynced: '尚未同步',
  searchIncomplete: '搜索结果可能不完整',
  searchComplete: '搜索范围完整',
  searchSyncedAt: '上次同步',
  searchNoSources: '没有可用的平台或账号来源。',
  searchResults: '搜索结果',
  openFullResults: '打开完整结果',
  searchQuickLimit: '最多显示 5 个匹配项目；打开完整结果可查看全部。',
  searchNoMatches: '没有符合这些条件的本地 Star。',
  filterUnconfirmed: '未经确认的 Star',
  backupTitle: 'JSON 备份与恢复',
  backupHelp:
    '可导出选定账号范围，也可先预览版本化备份再导入。恢复的平台快照仅代表历史数据，可访问状态会重置为未知。凭据、图片和对话不会导出。',
  backupScopes: '备份范围',
  backupNoScopes: '没有可导出的项目范围。',
  backupExport: '导出所选范围',
  backupExportDone: '备份文件已下载。',
  backupChooseFile: '选择 JSON 备份文件',
  backupStrategy: '冲突处理方式',
  backupKeepLocal: '保留本地值',
  backupUseImport: '使用导入值',
  backupMergeFields: '合并字段',
  backupPreview: '导入预览',
  backupVersion: '格式版本',
  backupAdded: '新增',
  backupUpdated: '更新',
  backupMatched: '匹配',
  backupAmbiguous: '身份不明确 · 不导入',
  backupNew: '新项目 · 将添加',
  backupTagLimit: '合并结果超过 50 个标签上限，此项目将跳过。',
  backupLocal: '本地值',
  backupImported: '导入值',
  backupResult: '结果',
  backupConfirmImport: '确认导入',
  backupImportConfirm:
    '将显示的合并结果应用到本地记录？身份不明确的项目及超出标签上限的合并会跳过。',
  backupImportDone: '导入完成',
  backupInvalid: '文件无效、版本不支持或文件过大，未修改本地记录。',
  gistBackupTitle: '可选的 GitHub Gist 云端备份',
  gistSyncTitle: 'Gist 自动同步',
  gistSyncHelp:
    '选择要同步到加密 Secret Gist 的数据。在新设备上可以先预览备份，查看其中的范围。',
  gistSyncSessionHelp:
    '备份密码保存在当前浏览器会话中。锁定同步或关闭浏览器会清除密码。',
  gistSyncEnable: '启用自动同步',
  gistSyncDisable: '关闭自动同步',
  gistSyncUpdateRange: '应用自动同步范围',
  gistSyncRangeHelp: '范围更改在应用后生效。此前备份的版本仍保存在 Gist 中。',
  gistSyncUnlock: '解锁自动同步',
  gistSyncLock: '锁定自动同步',
  gistSyncRun: '立即同步',
  gistSyncDisabled: '自动同步已关闭',
  gistSyncLocked: '备份密码已锁定',
  gistSyncPending: '有变更待同步',
  gistSyncRunning: '同步中…',
  gistSyncSuccess: '同步已完成',
  gistSyncFailed: '同步失败',
  gistSyncBaseError:
    '自动同步需要原有的加密 Secret Gist 备份。请选择加密备份或创建单独的备份。',
  gistSyncActiveError:
    '此 Gist 保存了同步基线。请创建单独的 Gist 进行新的手动备份。',
  gistSyncIdentityError:
    '同一仓库地址对应多个身份。请在管理页核对相关记录。其他记录仍可同步。',
  gistSyncConflicts: '同步冲突',
  gistSyncConflictsHelp:
    '比较下方版本，选择要在各设备保留的值。其他字段可以继续同步。',
  gistSyncNoConflicts: '没有未解决的同步冲突。',
  gistSyncRestoreConflicts:
    '此备份有未解决的同步冲突。请启用并解锁此 Gist 的同步，比较各版本后再恢复。',
  gistSyncLocalVersion: '此设备的值',
  gistSyncRemoteVersion: '云端版本',
  gistSyncEmptyVersion: '已清除',
  gistSyncRecord: '项目记录',
  gistSyncKeepRecord: '保留记录及其改动',
  gistSyncRemoveRecord: '删除记录',
  gistSyncConfirmChoice: '确认所选版本',
  gistSyncResolved: '版本已确认，等待同步。',
  gistSyncResolutionConfirm: '保留此版本并将选择同步到其他设备？',
  gistSyncChoiceStale:
    '本地记录或版本已更改。请同步并查看更新的版本，再确认选择。',
  gistSyncBackToManager: '返回管理页',
  gistBackupHelp:
    '使用单独的 GitHub gist scope Token；它与平台账号连接独立，也不要求连接 Gitee。忘记加密密码后无法恢复。',
  gistTokenPlaceholder: '粘贴具有 gist scope 的个人访问 Token',
  gistAuthorize: '授权 Gist',
  gistAuthorizing: '正在授权 Gist…',
  gistIdentity: 'Gist 授权身份',
  gistNotAuthorized: '尚未授权',
  gistDisconnect: '移除 Gist 授权',
  gistDisconnectConfirm:
    '移除此浏览器保存的 Gist Token？这不会删除云端 Gist，也不会在 GitHub 撤销 Token。',
  gistDisconnectDone:
    '此浏览器中的 Gist Token 已移除；云端 Gist 和平台账号未更改。',
  gistList: '列出我的 Gist',
  gistSelect: '备份目标 Gist',
  gistNoGists: '没有找到可管理的 Gist。',
  gistNoTarget: '未选择目标',
  gistScopeUnknown: '加密备份范围在恢复预览前不可见。',
  gistPassphraseRequired: '请先输入备份密码。',
  gistPublic: '公开 Gist',
  gistSecret: 'Secret Gist · 任何拿到 URL 的人都可读取',
  gistBackupScopes: 'Gist 备份数据范围',
  gistGiteeLocal: 'Gitee 数据默认留在本地；只有选择对应范围时才会备份。',
  gistScopesEmpty: '至少选择一个数据范围。',
  gistLastSuccess: '上次成功备份',
  gistNeverBackedUp: '此浏览器尚无成功的 Gist 备份。',
  gistBackup: '备份到所选 Gist',
  gistCreateSeparate: '另建 Gist 备份',
  gistBackupDone: 'Gist 备份已上传。',
  gistPassphrase: '独立备份密码',
  gistPassphraseHelp:
    '默认加密备份需要此密码。密码不会保存；恢复设备必须输入相同密码。',
  gistDownload: '下载当前 Gist 备份内容',
  gistDownloadDone: 'Gist 备份内容已下载。',
  gistRawPermissionHelp:
    '此 Gist 备份超过 GitHub 的内嵌文件返回限制；允许访问 gist.githubusercontent.com 后重试。',
  gistRawPermission: '允许读取完整备份文件',
  gistRawPermissionGranted: '已授权；请重试恢复或下载。',
  gistRestore: '预览 Gist 恢复',
  gistRestoreScopes: '备份包含的平台账号',
  gistPlainOption: '高级选项：允许未加密的 Secret Gist 备份',
  gistPlainDisclosure:
    '任何拿到 URL 的人都能读取未加密数据。Secret Gist 并非私有或访问受控；公开 Gist 还可能被检索发现。默认保持加密。',
  gistPlainConfirm:
    '要向此 Secret Gist 上传未加密管理数据吗？任何拿到 URL 的人都能读取。',
  gistPlainRestricted: '未加密备份只能写入 Secret Gist。',
  gistDelete: '删除云端 Gist',
  gistDeleteConfirm: '确定删除整个云端 Gist？',
  gistDeleteImpact: '这会删除该 Gist 的全部文件。本地记录和平台账号保持不变。',
  gistDeleteDone: '云端 Gist 已删除；本地记录和平台账号未更改。',
  gistBackupDecryptError: '密码错误或密文认证失败；未修改本地记录。',
  gistBackupUnencryptedError:
    '此备份未加密。仅对可信的 Secret Gist 启用高级选项；公开 Gist 中的明文会被拒绝。',
  gistTooLarge: 'Gist 备份超过 9 MiB 文件限制；请减少备份范围。',
  gistNotFound: '找不到所选 Gist 或备份文件。',
  aiChatTitle: 'AI 对话',
  aiIntro: '获取 Star 项目整理建议。助手仅根据你发送的文字提供建议。',
  aiSidebar: '配置和本地历史',
  aiProfiles: 'AI 配置',
  aiActiveProfile: '当前 AI 配置',
  aiChooseProfile: '选择一个配置',
  aiNewProfile: '新建配置',
  aiEditProfile: '编辑配置',
  aiDeleteProfile: '删除配置',
  aiDeleteProfileConfirm: '从此浏览器删除此配置及其 API Key？',
  aiProfileSaved: 'AI 配置已保存。',
  aiProfileDeleted: 'AI 配置已删除。',
  aiDiscardProfile: '放弃尚未保存的配置改动？',
  aiDiscardDraft: '放弃尚未发送的消息？',
  aiProfileName: '配置名称',
  aiProtocol: '协议',
  aiOpenAiChat: 'OpenAI Chat',
  aiOpenAiResponses: 'OpenAI Responses',
  aiAnthropicMessages: 'Anthropic Messages',
  aiEndpoint: 'API 地址',
  aiEndpointHelp: '填写此协议的完整 POST 地址。API Key 请填入专用字段。',
  aiHttpWarning: '我了解 HTTP 不加密，并信任此本地或内网地址。',
  aiHttpTarget: '此 HTTP 连接会以未加密的方式传输消息和 API Key（如有）。',
  aiModel: '模型 ID',
  aiApiKey: 'API Key',
  aiKeyHelp: '填写模型服务的 API Key。服务无需密钥时可留空。',
  aiKeyStored: '此浏览器已保存密钥。输入新密钥可替换。',
  aiRemoveKey: '移除已保存的 API Key',
  aiStreamingCapability: '此模型支持流式文本',
  aiStreaming: '流式',
  aiNonStreaming: '非流式',
  aiSaveProfile: '保存配置',
  aiSavingProfile: '正在保存配置…',
  aiHistory: '本地历史',
  aiUntitledConversation: '未收到回复的会话',
  aiNewConversation: '新对话',
  aiNoHistory: '暂无已保存的会话。',
  aiClearHistory: '清空历史',
  aiClearHistoryConfirm: '永久清空此浏览器中的所有 AI 对话历史？',
  aiDeleteConversation: '删除会话',
  aiDeleteConversationConfirm: '从此浏览器永久删除这段会话？',
  aiDeleteTurn: '删除此轮',
  aiDeleteTurnConfirm: '从本地历史删除此问题及其回复？',
  aiHistoryDeleted: '所选本地历史已删除。',
  aiConversation: '对话',
  aiRequestTarget: '请求目标',
  aiSelectBeforeSend: '请选择配置以指定消息发送目标。',
  aiPrivacy:
    '请求由扩展直接发往此地址，扩展的历史保存在此浏览器中。服务商可能按其政策保留你发送的内容。',
  aiContextHelp:
    '发送内容包括本次消息和此会话中使用同一配置版本的近期完整对话。API Key 仅填入配置表单。',
  aiMessage: '消息',
  aiSend: '发送',
  aiCancelRequest: '取消请求',
  aiYou: '你',
  aiAssistant: '助手',
  aiRunning: '正在等待模型回复…',
  aiSucceeded: '已完成',
  aiFailed: '请求失败。',
  aiCancelled: '请求已取消。',
  aiInterrupted: '请求已中断。',
  aiInterruptedHelp:
    '已收到的文字会保留在本地历史中。若要重试，请手动发送新消息。',
  aiGrantAccess: '允许访问此目标',
  aiPermissionGranted: '目标访问权限已允许。准备好后可重新发送。',
  aiEndpointError:
    '请输入有效的 HTTPS 地址，或使用本地及内网 HTTP 地址。URL 中请勿包含凭据、查询参数或片段。',
  aiHttpConfirmationError: '保存前请确认本地或内网 HTTP 例外。',
  aiKeyTargetError:
    '更改地址或协议时，请输入新目标的密钥，或移除已保存的密钥。',
  aiSecretError: '发送前请从消息或会话中移除已保存的密钥或 Token。',
  aiBusyError: '请求仍在运行。请取消或等待完成。',
  aiRedirectError:
    '接口返回了重定向。请核对服务并填入最终 HTTPS 地址或可信本地地址。',
  aiTruncatedError: '流在协议确认完成前结束。请检查连接，或尝试非流式模式。',
  aiCapabilityError:
    '请核对接口地址、模型 ID 和协议。若模型只提供非流式文本，请关闭配置中的流式选项。',
  aiTimeoutError: '模型响应超时。请检查地址和服务负载后重试。',
  aiIncompleteError: '回复尚未完整生成。请缩短请求，或选择输出容量更大的模型。',
  aiProviderError: '模型服务报告失败。请检查服务状态和配置后重试。',
  aiPermissionError: '请允许扩展访问所示目标后重试。',
  aiUnauthorizedError: '服务拒绝认证。请检查 API Key 及其模型权限。',
  aiInvalidResponseError: '响应格式与所选协议不符。请检查地址和流式设置。',
  aiNetworkError: '无法连接模型服务。请检查地址、证书及网络连接。',
  aiRateLimitError: '模型服务繁忙或已达配额。请检查配额或稍后重试。',
  aiConflictError: '配置或会话已在其他标签页更新。请核对所示目标后重试。',
  aiNotFoundError: '找不到该配置或会话。请从当前列表重新选择。',
  aiInvalidError:
    '请检查配置字段或消息长度。API Key 仅接受不含空格的可打印 ASCII 字符。',
};

export type TranslationKey = keyof typeof en;
export function messages(
  locale: 'zh-CN' | 'en',
): Record<TranslationKey, string> {
  return locale === 'zh-CN' ? zh : en;
}

export function errorKey(error: unknown): TranslationKey {
  switch (error instanceof Error ? error.message : '') {
    case 'search-invalid':
      return 'searchInvalid';
    case 'conflict':
      return 'conflict';
    case 'extension-only':
      return 'extensionOnlyError';
    case 'invalid':
      return 'invalidError';
    case 'forbidden':
      return 'forbiddenError';
    case 'storage':
      return 'storageError';
    case 'permission':
      return 'permissionRequired';
    case 'network':
      return 'syncErrorNetwork';
    case 'rate-limited':
      return 'syncErrorRateLimited';
    case 'unauthorized':
      return 'syncErrorUnauthorized';
    case 'invalid-response':
      return 'syncErrorInvalidResponse';
    case 'unsupported':
      return 'syncErrorUnsupported';
    case 'unconfirmed':
      return 'claimUnconfirmed';
    case 'backup-decrypt':
      return 'gistBackupDecryptError';
    case 'backup-unencrypted':
      return 'gistBackupUnencryptedError';
    case 'gist-sync-base':
      return 'gistSyncBaseError';
    case 'gist-sync-identity':
      return 'gistSyncIdentityError';
    case 'gist-sync-active':
      return 'gistSyncActiveError';
    case 'gist-too-large':
      return 'gistTooLarge';
    case 'not-found':
      return 'gistNotFound';
    default:
      return 'unknownError';
  }
}

export const aiProtocolKeys = {
  'openai-chat': 'aiOpenAiChat',
  'openai-responses': 'aiOpenAiResponses',
  'anthropic-messages': 'aiAnthropicMessages',
} as const satisfies Record<AiProtocol, TranslationKey>;

const aiErrorKeys = new Map<string, TranslationKey>([
  ['ai-endpoint', 'aiEndpointError'],
  ['ai-http-confirmation', 'aiHttpConfirmationError'],
  ['ai-key-target', 'aiKeyTargetError'],
  ['ai-secret', 'aiSecretError'],
  ['ai-busy', 'aiBusyError'],
  ['ai-interrupted', 'aiInterruptedHelp'],
  ['ai-redirect', 'aiRedirectError'],
  ['ai-stream-truncated', 'aiTruncatedError'],
  ['ai-capability', 'aiCapabilityError'],
  ['ai-timeout', 'aiTimeoutError'],
  ['ai-incomplete', 'aiIncompleteError'],
  ['ai-provider', 'aiProviderError'],
  ['permission', 'aiPermissionError'],
  ['unauthorized', 'aiUnauthorizedError'],
  ['invalid-response', 'aiInvalidResponseError'],
  ['network', 'aiNetworkError'],
  ['rate-limited', 'aiRateLimitError'],
  ['conflict', 'aiConflictError'],
  ['not-found', 'aiNotFoundError'],
  ['invalid', 'aiInvalidError'],
]);

export function aiErrorKey(error: unknown): TranslationKey {
  return (
    (error instanceof Error ? aiErrorKeys.get(error.message) : undefined) ??
    errorKey(error)
  );
}
