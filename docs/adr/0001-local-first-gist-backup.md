---
Status: accepted
---
# Local-first data with encrypted optional GitHub Gist backup

The extension keeps Star 项目 and 项目管理记录 locally as the runtime source and uses an optional GitHub Gist as a synchronised backup/import/export target. This avoids requiring a project-owned backend and preserves offline use; Gist failures cannot block local reads or writes. The default Gist payload is a client-encrypted, versioned JSON envelope: credentials, chat history, images, and the encryption password never enter the Gist. GitHub's Secret Gist visibility is not treated as privacy because anyone with its URL can read an unencrypted payload.

## Considered Options

- Project-owned cloud database: rejected for the first release because it requires a project account, backend operations, and custody of personal Star data.
- Gist-only runtime storage: rejected because network/API failure and concurrent edits would block core management.
- Manual export only: rejected because it does not meet the confirmed near-real-time backup requirement.
- Unencrypted Secret Gist by default: rejected because a leaked URL exposes personal notes and explanations.

## Consequences

Users must enter an independent encryption password on a new device. A forgotten password cannot be recovered by the project. An explicit advanced option may disable payload encryption only after showing the Secret Gist disclosure.
