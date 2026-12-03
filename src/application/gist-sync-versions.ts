import { z } from 'zod';
import {
  backupProjectSchema,
  MAX_BACKUP_PROJECTS,
  parseBackup,
} from './backup';
import {
  decryptBackup,
  decryptBackupPayload,
  encryptBackupPayload,
} from './gist-crypto';
import type {
  BackupDocument,
  BackupProject,
  BackupProjectScope,
  GistSyncConflict,
  GistSyncField,
  GistSyncFile,
  Platform,
  RecordFields,
} from './types';
import { ApplicationError, recordFieldsSchema, validated } from './validation';

export const syncFields = ['note', 'explanation', 'tags'] as const;
const registers = ['present', ...syncFields] as const;
type Field = GistSyncField;
export type SyncValues = RecordFields & { present: boolean };
const deviceSchema = z.uuid();
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const clockSchema = z.record(
  z.union([deviceSchema, z.literal('seed')]),
  z.number().int().positive(),
);
const versionSchema = <T extends z.ZodType>(value: T) =>
  z.strictObject({ clock: clockSchema, value });
const projectSchema = backupProjectSchema.omit({ record: true });
const entrySchema = z.strictObject({
  project: projectSchema,
  fields: z.strictObject({
    present: versionSchema(z.boolean()).optional(),
    metadata: clockSchema.optional(),
    note: versionSchema(recordFieldsSchema.shape.note).optional(),
    explanation: versionSchema(recordFieldsSchema.shape.explanation).optional(),
    tags: versionSchema(recordFieldsSchema.shape.tags).optional(),
  }),
});
const deviceDocumentSchema = z.strictObject({
  format: z.literal('star-manager-sync'),
  version: z.literal(1),
  device: deviceSchema,
  baseline: digestSchema,
  gistId: idSchema,
  entries: z.array(entrySchema).max(MAX_BACKUP_PROJECTS),
});
export const gistSyncIdSchema = idSchema;
export const gistSyncChoiceSchema = z.strictObject({
  id: z.string().min(1).max(8192),
  version: z.string().min(1).max(32768),
});
export const syncBaselineFilePattern =
  /^star-manager-sync-baseline-([a-f0-9]{64})\.json$/;
export const syncFilePattern =
  /^star-manager-sync-([a-f\d-]{36})-([a-f\d-]{36})\.json$/;

export type SyncProject = z.infer<typeof projectSchema>;
export type SyncEntry = z.infer<typeof entrySchema>;
type Clock = z.infer<typeof clockSchema>;
type Register<T> = { clock: Clock; value: T };
type Versions = { [K in Field]: Register<SyncValues[K]> };
type Heads = { [K in Field]: Versions[K][] };
export type SyncHeads = {
  project: SyncProject;
  metadata?: Clock;
  fields: Heads;
};
const empty: SyncValues = {
  present: false,
  note: '',
  explanation: '',
  tags: [],
};
const EPOCH = '1970-01-01T00:00:00.000Z';

export function portableScopeKey(
  platform: Platform,
  scope: BackupProjectScope,
): string {
  if (scope.kind === 'unclaimed') return `${platform}:unclaimed:${scope.id}`;
  return scope.platformUserId
    ? `${platform}:user:${scope.platformUserId}`
    : `${platform}:pending:${platform === 'github' ? scope.login.toLowerCase() : scope.login}`;
}

function scopeKey(project: SyncProject): string {
  return portableScopeKey(project.repository.platform, project.scope);
}

export function projectSyncKey(project: SyncProject): string {
  return JSON.stringify([
    scopeKey(project),
    project.repository.stableId ?? project.repository.url,
  ]);
}

function aliases(project: SyncProject): string[] {
  return [project.repository.url, ...(project.repository.previousUrls ?? [])];
}

// A URL is only an alias for a stable identity when it has one possible owner.
export function indexSyncProjects(projects: SyncProject[]) {
  const stableByUrl = new Map<string, Set<string>>();
  const urlKey = (project: SyncProject, url: string) =>
    JSON.stringify([scopeKey(project), url]);
  for (const project of projects) {
    if (project.repository.stableId === null) continue;
    for (const url of aliases(project)) {
      const key = urlKey(project, url);
      const stable = stableByUrl.get(key) ?? new Set<string>();
      stable.add(projectSyncKey(project));
      stableByUrl.set(key, stable);
    }
  }
  return (project: SyncProject) => {
    if (project.repository.stableId !== null) return projectSyncKey(project);
    const stable = new Set(
      aliases(project).flatMap((url) => [
        ...(stableByUrl.get(urlKey(project, url)) ?? []),
      ]),
    );
    return stable.size === 1
      ? ([...stable][0] ?? projectSyncKey(project))
      : projectSyncKey(project);
  };
}

export function ambiguousSyncKeys(
  projects: SyncProject[],
  key: (project: SyncProject) => string,
): Set<string> {
  const idsByUrl = new Map<string, Set<string>>();
  for (const project of projects) {
    for (const url of aliases(project)) {
      const scopedUrl = JSON.stringify([scopeKey(project), url]);
      const ids = idsByUrl.get(scopedUrl) ?? new Set<string>();
      ids.add(key(project));
      idsByUrl.set(scopedUrl, ids);
    }
  }
  return new Set(
    [...idsByUrl.values()]
      .filter((ids) => ids.size > 1)
      .flatMap((ids) => [...ids]),
  );
}

export async function readSyncCloud(
  gistId: string,
  cloud: {
    public: boolean;
    base: string;
    pinnedBaseline?: string;
    versions: GistSyncFile[];
  },
  password: string,
  expectedBaseline?: string,
) {
  if (cloud.public) throw new ApplicationError('gist-sync-base');
  const bytes = new TextEncoder().encode(cloud.base);
  const baseline = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
  if (
    (expectedBaseline && baseline !== expectedBaseline) ||
    (cloud.pinnedBaseline && baseline !== cloud.pinnedBaseline)
  )
    throw new ApplicationError('gist-sync-base');
  const seed = await decryptBackup(parseJson(cloud.base), password);
  const versions = [];
  for (const file of cloud.versions) {
    const device = syncFilePattern.exec(file.name)?.[1];
    const document = validated(
      deviceDocumentSchema,
      await decryptBackupPayload(parseJson(file.content), password),
    );
    if (
      document.gistId !== gistId ||
      document.baseline !== baseline ||
      document.device !== device
    )
      throw new ApplicationError('gist-sync-base');
    const projects = parseBackup({
      ...seed,
      projects: document.entries.map(({ project }) => ({
        ...project,
        record: { note: '', explanation: '', tags: [], updatedAt: EPOCH },
      })),
    }).projects;
    const entries = document.entries.map((entry, index) => {
      const project = projects[index];
      if (
        !project ||
        (entry.fields.metadata && !entry.fields.metadata[document.device]) ||
        registers.some((field) => {
          const version = entry.fields[field];
          return version && !version.clock[document.device];
        })
      )
        throw new ApplicationError('invalid');
      return { ...entry, project: projectMetadata(project) };
    });
    if (
      new Set(entries.map(({ project }) => projectSyncKey(project))).size !==
      entries.length
    )
      throw new ApplicationError('invalid');
    versions.push({ name: file.name, device: document.device, entries });
  }
  return { baseline, seed, versions };
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    throw new ApplicationError('invalid');
  }
}

export async function makeSyncFile(
  gistId: string,
  baseline: string,
  device: string,
  entries: SyncEntry[],
  password: string,
): Promise<GistSyncFile> {
  const payload = validated(deviceDocumentSchema, {
    format: 'star-manager-sync',
    version: 1,
    gistId,
    baseline,
    device,
    entries,
  });
  return {
    name: `star-manager-sync-${device}-${crypto.randomUUID()}.json`,
    content: JSON.stringify(await encryptBackupPayload(payload, password)),
  };
}

export function projectMetadata(project: BackupProject): SyncProject {
  return {
    scope: project.scope,
    repository: project.repository,
    starState: project.starState,
    starredAt: project.starredAt,
    availability: project.availability,
    lastCheckedAt: project.lastCheckedAt,
  };
}

export function valuesOf(project: BackupProject): SyncValues {
  const { note, explanation, tags } = project.record;
  return { present: true, note, explanation, tags };
}

export function seedEntry(project: BackupProject): SyncEntry {
  const fields: SyncEntry['fields'] = {};
  const values = valuesOf(project);
  for (const field of registers) {
    // Empty values on the baseline do not conflict with a first edit on a new device.
    setRegister(fields, field, {
      value: values[field],
      clock: equalValue(values[field], empty[field]) ? {} : { seed: 1 },
    });
  }
  return {
    project: projectMetadata(project),
    fields: { ...fields, metadata: { seed: 1 } },
  };
}

export function equalValue(
  a: SyncValues[Field],
  b: SyncValues[Field],
): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((tag, index) => tag === b[index])
    : a === b;
}

function covers(a: Clock, b: Clock): boolean {
  return Object.entries(b).every(([device, tick]) => (a[device] ?? 0) >= tick);
}

function mergeClock(clocks: Clock[]): Clock {
  const merged: Clock = {};
  for (const clock of clocks)
    for (const [device, tick] of Object.entries(clock))
      merged[device] = Math.max(merged[device] ?? 0, tick);
  return merged;
}

function versionId(clock: Clock): string {
  return JSON.stringify(
    Object.entries(clock).sort(([a], [b]) => a.localeCompare(b)),
  );
}

function setRegister<K extends Field>(
  fields: SyncEntry['fields'],
  field: K,
  value: Versions[K],
) {
  // Keep the key and its value correlated when writing to the mapped field object.
  const target: { [P in Field]?: Versions[P] | undefined } = fields;
  target[field] = value;
}

function addHead<K extends Field>(
  heads: Heads,
  field: K,
  candidate: Versions[K],
) {
  const peers = heads[field];
  for (const peer of peers) {
    if (!covers(peer.clock, candidate.clock)) continue;
    if (
      covers(candidate.clock, peer.clock) &&
      !equalValue(peer.value, candidate.value)
    )
      throw new ApplicationError('invalid');
    return;
  }
  peers.splice(
    0,
    peers.length,
    ...peers.filter((peer) => !covers(candidate.clock, peer.clock)),
    candidate,
  );
}

export function mergeSyncEntries(
  entries: SyncEntry[],
  key: (project: SyncProject) => string,
): Map<string, SyncHeads> {
  const merged = new Map<string, SyncHeads>();
  for (const entry of entries) {
    const id = key(entry.project);
    const current = merged.get(id) ?? {
      project: entry.project,
      fields: { present: [], note: [], explanation: [], tags: [] },
    };
    const candidate = entry.fields.metadata;
    const previous = current.metadata;
    if (
      (candidate &&
        (!previous ||
          (!covers(previous, candidate) &&
            (covers(candidate, previous) ||
              versionId(candidate) > versionId(previous))))) ||
      (!candidate &&
        !previous &&
        current.project.repository.stableId === null &&
        entry.project.repository.stableId !== null)
    ) {
      current.project = entry.project;
      if (candidate) current.metadata = candidate;
    }
    for (const field of registers) {
      const version = entry.fields[field];
      if (version) addHead(current.fields, field, version);
    }
    merged.set(id, current);
  }
  return merged;
}

export function versionChanges(
  project: SyncProject,
  changes: Partial<SyncValues>,
  context: Heads,
  device: string,
  tick: number,
  metadata?: Clock,
): SyncEntry {
  const fields: SyncEntry['fields'] = {};
  for (const field of registers) {
    const value = changes[field];
    if (value === undefined) continue;
    setRegister(fields, field, {
      value,
      clock: {
        ...mergeClock(context[field].map((version) => version.clock)),
        [device]: tick,
      },
    });
  }
  if (metadata) fields.metadata = { ...metadata, [device]: tick };
  return { project, fields };
}

export function blankHeads(): Heads {
  return { present: [], note: [], explanation: [], tags: [] };
}

export function localEditContext(
  heads: Heads,
  displayed: SyncValues,
  device: string,
): Heads {
  function branch<K extends Field>(field: K): Versions[K][] {
    const options = heads[field];
    return options.every((option) => equalValue(option.value, displayed[field]))
      ? options
      : options.filter(
          (option) =>
            option.clock[device] && equalValue(option.value, displayed[field]),
        );
  }
  return {
    present: branch('present'),
    note: branch('note'),
    explanation: branch('explanation'),
    tags: branch('tags'),
  };
}

export function resolveField(
  head: SyncHeads,
  field: GistSyncField,
  version: string,
  device: string,
  tick: number,
): SyncEntry {
  const chosen = head.fields[field].find(
    (option) => versionId(option.clock) === version,
  );
  if (!chosen) throw new ApplicationError('conflict');
  return versionChanges(
    head.project,
    { [field]: chosen.value },
    head.fields,
    device,
    tick,
  );
}

export function cloudValues(head: SyncHeads, local?: SyncValues): SyncValues {
  function value<K extends keyof RecordFields>(field: K): SyncValues[K] {
    const versions = head.fields[field];
    if (
      local &&
      versions.some((version) => equalValue(version.value, local[field]))
    )
      return local[field];
    return (
      [...versions].sort((a, b) =>
        versionId(a.clock).localeCompare(versionId(b.clock)),
      )[0]?.value ?? empty[field]
    );
  }
  return {
    // During a removal conflict each device retains its own view until a choice.
    present:
      local && head.fields.present.some(({ value }) => value === local.present)
        ? local.present
        : head.fields.present.length > 0 &&
          head.fields.present.every(({ value }) => value),
    note: value('note'),
    explanation: value('explanation'),
    tags: value('tags'),
  };
}

export function packHeads(heads: Map<string, SyncHeads>): SyncEntry[] {
  const entries: SyncEntry[] = [];
  for (const { project, fields, metadata } of heads.values()) {
    const packed: SyncEntry['fields'][] = [{ ...(metadata && { metadata }) }];
    for (const field of registers)
      for (const [index, register] of fields[field].entries()) {
        const row = (packed[index] ??= {});
        setRegister(row, field, register);
      }
    entries.push(...packed.map((fields) => ({ project, fields })));
  }
  return entries;
}

export function entriesCover(
  published: Map<string, SyncHeads>,
  entries: SyncEntry[],
  key: (project: SyncProject) => string,
): boolean {
  return entries.every(({ project, fields }) => {
    const head = published.get(key(project));
    return (
      head !== undefined &&
      (!fields.metadata ||
        (head.metadata && covers(head.metadata, fields.metadata))) &&
      registers.every((field) => {
        const version = fields[field];
        return (
          !version ||
          head.fields[field].some((peer) => covers(peer.clock, version.clock))
        );
      })
    );
  });
}

export function recordChanges(
  previous: SyncValues,
  current: SyncValues,
): Partial<SyncValues> {
  const changes: Partial<SyncValues> = {};
  for (const field of registers)
    if (!equalValue(previous[field], current[field]))
      Object.assign(changes, { [field]: current[field] });
  return changes;
}

export const emptySyncValues: SyncValues = empty;

export function syncConflicts(
  key: string,
  head: SyncHeads,
  local?: SyncValues,
): GistSyncConflict[] {
  const presence = head.fields.present;
  const presenceConflict =
    presence.some(({ value }) => value) && presence.some(({ value }) => !value);
  const fields: readonly GistSyncField[] = presenceConflict
    ? ['present']
    : cloudValues(head).present
      ? syncFields
      : [];
  return fields.flatMap((field) => {
    const options = head.fields[field];
    if (
      !options.some((version) =>
        options.some((other) => !equalValue(version.value, other.value)),
      )
    )
      return [];
    const versions = options
      .map(({ clock, value }) => ({
        id: versionId(clock),
        value,
        deleted: equalValue(value, empty[field]),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return [
      {
        // Including the complete frontier makes every confirmation conditional on the displayed comparison.
        id: JSON.stringify([key, field, versions.map((version) => version.id)]),
        repositoryUrl: head.project.repository.url,
        scope: head.project.scope,
        field,
        localVersion: local
          ? (versions.find((version) => equalValue(version.value, local[field]))
              ?.id ?? null)
          : null,
        versions,
      },
    ];
  });
}

export function restoreSyncDocument(
  seed: BackupDocument,
  entries: SyncEntry[],
) {
  const all = [...seed.projects.map(seedEntry), ...entries];
  const merged = mergeSyncEntries(
    all,
    indexSyncProjects(all.map((entry) => entry.project)),
  );
  const projects: BackupProject[] = [];
  let syncConflictCount = 0;
  for (const [key, head] of merged) {
    const values = cloudValues(head);
    syncConflictCount += syncConflicts(key, head).length;
    if (!values.present && !head.fields.present.some(({ value }) => value))
      continue;
    const { note, explanation, tags } = values;
    projects.push({
      ...head.project,
      record: { note, explanation, tags, updatedAt: seed.exportedAt },
    });
  }
  return { document: parseBackup({ ...seed, projects }), syncConflictCount };
}
