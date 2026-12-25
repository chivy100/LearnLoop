import { localizeValidationMessage } from '../i18n/vi.js';

export function FormValidationSummary({ message, errors, id = 'form-validation-summary' }) {
  const entries = Object.entries(errors || {});
  if (!message || entries.length === 0) return null;
  return (
    <div className="alert alert-error mb-4" id={id} role="alert" aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className="font-semibold">{localizeValidationMessage(message)}</p>
      <ul className="mt-1 list-disc pl-5">
        {entries.map(([field, error]) => <li key={field}>{localizeValidationMessage(error)}</li>)}
      </ul>
    </div>
  );
}

export function FieldValidationMessage({ id, children }) {
  if (!children) return null;
  return <span id={id} className="field-error text-sm text-danger" aria-live="polite">{localizeValidationMessage(children)}</span>;
}
