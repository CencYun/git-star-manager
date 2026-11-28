---
Status: accepted
---
# Local search is authoritative for AI queries

Natural-language AI requests are converted into structured queries, then executed by the local Star 检索 module over the complete locally synced index. The model receives the resulting records for explanation or follow-up, but it is not allowed to act as the database, silently omit records, or invent local results. This preserves exactness and makes incomplete sync visible instead of turning it into a false negative.

## Consequences

- AI tools need a narrow structured-query interface rather than arbitrary access to the local store.
- Batch AI writes must derive their target set from a local query and show that set before confirmation.
- Semantic/vector search is not part of the first-release exact-search contract.
