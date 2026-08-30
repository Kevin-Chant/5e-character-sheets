import { useState } from "react";

export interface ComboboxOption<T> {
  label: string;
  value: T;
}

export interface ComboboxGroup<T> {
  label: string;
  options: ComboboxOption<T>[];
}

interface ComboboxProps<T> {
  // The input's text, controlled by the caller; it doubles as the filter.
  value: string;
  groups: ComboboxGroup<T>[];
  onType: (text: string) => void;
  onPick: (value: T, label: string) => void;
  placeholder?: string;
  // Enter on an exact label match picks it and consumes the key (so a
  // modal's save doesn't fire mid-pick); no-op when it's already picked.
  pickExactOnEnter?: boolean;
  pickedLabel?: string;
  autoFocus?: boolean;
  openOnMount?: boolean;
  // Presentation is per-site — an in-flow list grows a modal instead of
  // overflowing it, the builder's floats — so the class hooks are props.
  className?: string;
  inputClassName?: string;
  listClassName?: string;
  optionClassName?: string;
}

// The free-text suggestion popup: an input whose text filters the known,
// grouped options while still accepting values off the list. Distinct from
// `<Select>`, whose value must come from the list.
export default function Combobox<T>({
  value,
  groups,
  onType,
  onPick,
  placeholder,
  pickExactOnEnter,
  pickedLabel,
  autoFocus,
  openOnMount,
  className = "typeahead",
  inputClassName,
  listClassName = "typeahead-list rounded-border-box",
  optionClassName = "typeahead-option",
}: ComboboxProps<T>) {
  const [open, setOpen] = useState(!!openOnMount);

  const q = value.trim().toLowerCase();
  const filtered = groups
    .map((group) => ({
      label: group.label,
      options: group.options.filter((o) => o.label.toLowerCase().includes(q)),
    }))
    .filter((group) => group.options.length > 0);

  const pick = (option: ComboboxOption<T>) => {
    onPick(option.value, option.label);
    setOpen(false);
  };

  return (
    <div className={className}>
      <input
        type="text"
        autoFocus={autoFocus}
        className={inputClassName}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (!pickExactOnEnter || e.key !== "Enter") return;
          const exact = filtered
            .flatMap((group) => group.options)
            .find((o) => o.label.toLowerCase() === q);
          if (exact && exact.label !== pickedLabel) {
            e.preventDefault();
            e.stopPropagation();
            pick(exact);
          }
        }}
      />
      {open && filtered.length > 0 && (
        <ul className={listClassName}>
          {filtered.map((group) => (
            <li key={group.label} className="typeahead-group">
              {group.label && (
                <span className="typeahead-group-label">{group.label}</span>
              )}
              <ul>
                {group.options.map((option) => (
                  <li key={option.label}>
                    <button
                      type="button"
                      className={optionClassName}
                      // Keep the input focused so the click lands before blur.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(option)}
                    >
                      {option.label}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
