---
Status: accepted
---
# DOM page enhancement is supplemental to platform synchronization

The extension injects a narrowly scoped 网页备注入口 into supported GitHub and Gitee pages so a user can annotate a repository immediately after starring it. Content scripts may observe the page DOM and local page transitions, but platform APIs remain the source for full synchronization and canonical repository metadata. If DOM recognition fails, the extension must not block the platform or fabricate a Star state; the popup and independent management page remain usable.

## Considered Options

- DOM scraping as the primary data source: rejected because page structure changes and partial page state cannot provide reliable full-list synchronization.
- No page integration: rejected because it loses the immediate post-Star annotation workflow that motivated the feature.
