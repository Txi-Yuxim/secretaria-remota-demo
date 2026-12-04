import { ui } from './styles';

/** Labelled form fields. Server components: they render inside ActionForm or plain forms. */

export function TextField({
  label,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; name: string }) {
  return (
    <label className={ui.label}>
      <span className={ui.labelText}>{label}</span>
      <input className={ui.input} {...props} />
      {hint && <span className={ui.hint}>{hint}</span>}
    </label>
  );
}

export function SelectField({
  label,
  options,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <label className={ui.label}>
      <span className={ui.labelText}>{label}</span>
      <select className={ui.input} {...props}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CheckboxField({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string }) {
  return (
    <label className="flex items-center gap-3 py-1">
      <input type="checkbox" className="size-5" {...props} />
      <span>{label}</span>
    </label>
  );
}

export function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}
