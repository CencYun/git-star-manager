import { useUI } from './provider';

interface TextFieldProps {
  id: string;
  value: string;
  onChange(value: string): void;
}

export function NoteField({
  id,
  value,
  onChange,
  compact,
}: TextFieldProps & { compact?: boolean }) {
  const { t } = useUI();
  return (
    <div className="sm-field">
      <label htmlFor={id}>
        {t.note}{' '}
        <span className="sm-help" aria-hidden="true">
          {value.length}/2000
        </span>
      </label>
      <textarea
        id={id}
        maxLength={2000}
        rows={compact ? 2 : 3}
        placeholder={t.notePlaceholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function TagsField({ id, value, onChange }: TextFieldProps) {
  const { t } = useUI();
  return (
    <div className="sm-field">
      <label htmlFor={id}>{t.tags}</label>
      <textarea
        id={id}
        rows={2}
        placeholder={t.tagsPlaceholder}
        value={value}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-help`} className="sm-help">
        {t.tagsHelp}
      </p>
    </div>
  );
}

export function parseTags(tags: string) {
  return tags.split(/[,，\n]/u);
}
