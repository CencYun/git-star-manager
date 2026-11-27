# Domain Docs

How engineering skills consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- `GLOSSARY.md` at the repo root.
- ADRs in `docs/adr/` that touch the area you are about to work in.

If either is absent, proceed silently. Do not flag the absence or suggest creating domain docs upfront. `/domain-modeling` (also reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions get resolved.

## File structure

Single-context layout, with paths relative to the repository root:

- `GLOSSARY.md`: domain vocabulary.
- `docs/adr/`: architectural decision records.

## Use the glossary's vocabulary

When output names a domain concept, including issue titles, refactor proposals, hypotheses, and test names, use the glossary's term rather than synonyms it explicitly avoids.

If a needed concept is absent, reconsider whether it belongs to the domain or note the gap for `/domain-modeling`.

## Flag ADR conflicts

When output contradicts an existing ADR, surface the conflict explicitly rather than silently overriding it. Identify the ADR and explain why its decision is worth reopening.
