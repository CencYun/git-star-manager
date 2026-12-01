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
};

export type TranslationKey = keyof typeof en;
export function messages(
  locale: 'zh-CN' | 'en',
): Record<TranslationKey, string> {
  return locale === 'zh-CN' ? zh : en;
}

export function errorKey(error: unknown): TranslationKey {
  switch (error instanceof Error ? error.message : '') {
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
    default:
      return 'unknownError';
  }
}
