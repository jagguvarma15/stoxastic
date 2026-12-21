import type { Icon } from '@primer/octicons-react';

/** One of a few, all in view: Primer's segmented control. */
export function Choice<Value extends string>({ label, value, options, onChange, className = '' }: { label: string; value: Value; options: ReadonlyArray<readonly [Value, string, Icon?]>; onChange(value: Value): void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={`segmented ${className}`}>
      {options.map(([each, text, Shown]) => (
        <button key={each} type="button" role="radio" aria-checked={each === value} onClick={() => onChange(each)}>
          {Shown && <Shown size={16} />}
          {text}
        </button>
      ))}
    </div>
  );
}
