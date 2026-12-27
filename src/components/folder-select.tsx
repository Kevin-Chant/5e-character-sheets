import { useDatastore } from "src/lib/hooks/use-datastore";
import { attachedFolder, folderNames } from "src/lib/folders";
import Select from "src/components/select";

export const ALL_SHEETS_LABEL = "All your sheets";

// Which folder a game draws its sheets from; undefined is all of them.
export default function FolderSelect({
  value,
  onChange,
}: {
  value?: string;
  onChange: (folder?: string) => void;
}) {
  const { characters, folders } = useDatastore();
  return (
    <Select
      label="Which folder this game uses"
      value={attachedFolder(characters, folders, value) ?? ""}
      placeholder={ALL_SHEETS_LABEL}
      clearable
      clearLabel={ALL_SHEETS_LABEL}
      options={folderNames(characters, folders).map((name) => ({
        value: name,
        label: name,
      }))}
      onChange={(name) => onChange(name || undefined)}
    />
  );
}
