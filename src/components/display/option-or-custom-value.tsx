import React, { useState } from "react";
import { GroupedOptionsList, OptionsList } from "src/lib/types";
import Combobox from "src/components/combobox";
import Select from "src/components/select";

interface OptionOrCustomValueProps {
  value: any;
  setValue: (newVal: any) => void;
  options: OptionsList;
  customDefaultValue: any;
  customValueHelpText: string;
  customInputType: "number" | "text";
  allowUndefined?: boolean;
  undefinedHelpText?: string;
  autoFocus?: boolean;
}

// Normalize either list shape into groups; a flat list becomes a single
// label-less group so rendering can treat both uniformly.
function toGroups(options: OptionsList): GroupedOptionsList {
  if (options.length === 0) return [];
  return typeof options[0] === "string"
    ? [{ label: "", options: options as string[] }]
    : (options as GroupedOptionsList);
}

// Text values get a typeahead combobox: free text doubling as a filter over
// the known, grouped options. Typing writes through immediately (the free
// text *is* the value); a pick just settles both on the option.
function Typeahead({
  value,
  setValue,
  groups,
  flat,
  customDefaultValue,
  customValueHelpText,
  allowUndefined,
  undefinedHelpText,
  autoFocus,
}: {
  groups: GroupedOptionsList;
  flat: string[];
} & Omit<OptionOrCustomValueProps, "options" | "customInputType">) {
  const [query, setQuery] = useState<string>(
    value == null ? "" : String(value),
  );

  if (allowUndefined && value === undefined) {
    return (
      <div className="row">
        <button onClick={() => setValue(flat[0] || customDefaultValue)}>
          {undefinedHelpText}
        </button>
      </div>
    );
  }

  return (
    <Combobox<string>
      value={query}
      placeholder={customValueHelpText}
      autoFocus={autoFocus}
      openOnMount={!!autoFocus}
      groups={groups.map((group) => ({
        label: group.label,
        options: group.options.map((o) => ({ label: o, value: o })),
      }))}
      onType={(text) => {
        setQuery(text);
        setValue(text);
      }}
      onPick={(option) => {
        setValue(option);
        setQuery(option);
      }}
    />
  );
}

export default function OptionOrCustomValue({
  value,
  setValue,
  options,
  customDefaultValue,
  customValueHelpText,
  customInputType,
  allowUndefined,
  undefinedHelpText,
  autoFocus,
}: OptionOrCustomValueProps) {
  const groups = toGroups(options);
  const flat = groups.flatMap((group) => group.options);

  if (customInputType === "text") {
    return (
      <Typeahead
        value={value}
        setValue={setValue}
        groups={groups}
        flat={flat}
        customDefaultValue={customDefaultValue}
        customValueHelpText={customValueHelpText}
        allowUndefined={allowUndefined}
        undefinedHelpText={undefinedHelpText}
        autoFocus={autoFocus}
      />
    );
  }

  if (flat.includes(value) || (value === "undefined" && allowUndefined)) {
    return (
      <Select
        className="font-large"
        label={customValueHelpText}
        value={value}
        options={[
          ...flat.map((option) => ({ value: option, label: option })),
          { value: "custom", label: "Other" },
          ...(allowUndefined ? [{ value: "undefined", label: "None" }] : []),
        ]}
        onChange={(next) => {
          if (next === "custom") {
            setValue(customDefaultValue);
          } else if (next === "undefined") {
            setValue(undefined);
          } else {
            setValue(next);
          }
        }}
      />
    );
  }
  if (allowUndefined && value === undefined) {
    return (
      <div className="row">
        <button onClick={() => setValue(flat[0] || customDefaultValue)}>
          {undefinedHelpText}
        </button>
      </div>
    );
  }
  return (
    <>
      <p>{customValueHelpText}</p>
      <input
        type="number"
        min={0}
        value={value}
        onChange={(e) => setValue(parseInt(e.target.value))}
      ></input>
    </>
  );
}
