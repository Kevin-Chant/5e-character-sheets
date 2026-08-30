import {
  CLOUD_DEFAULT_HOST,
  Theme,
  useSettings,
} from "src/lib/hooks/use-settings";
import { useSharingSessions } from "src/lib/hooks/use-sharing-session";
import InputField from "../input-field";
import IdentityFields from "../identity-fields";
import AutosaveSettings from "./autosave-settings";
import LiveSessionsSettings from "./live-sessions-settings";
import SettingsSection from "./settings-section";
import SidecarHealthCheck from "./sidecar-health-check";
import Select from "src/components/select";

export default function GeneralSettings() {
  const { settings, updateSetting, resetSettings } = useSettings();
  const { resetDefaultIdentity } = useSharingSessions();
  return (
    <div className="settings-sections">
      <SettingsSection
        title="Appearance"
        description="Choose how the app looks. System follows your device setting."
      >
        <Select
          label="Appearance"
          value={settings.theme}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          onChange={(value) => updateSetting("theme", value as Theme)}
        />
      </SettingsSection>

      <SettingsSection
        title="Default mode"
        description="Whether sheets open ready to edit or locked for play. You can always switch a sheet with the lock button in the header."
      >
        <Select
          label="Default mode"
          value={settings.openInEditMode ? "edit" : "play"}
          options={[
            { value: "edit", label: "Edit mode" },
            { value: "play", label: "Play mode" },
          ]}
          onChange={(value) =>
            updateSetting("openInEditMode", value === "edit")
          }
        />
      </SettingsSection>

      <AutosaveSettings />

      <SettingsSection
        title="Automatic live sessions"
        description="When you open a Google Drive character you've shared (or that was shared with you), start or join a live co-editing session automatically, so edits sync instead of overwriting each other. Turn off to share manually with the toggle in each sheet."
      >
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={settings.autoLiveSession}
            onChange={(e) => updateSetting("autoLiveSession", e.target.checked)}
          />
          Auto-connect shared Drive characters
        </label>
      </SettingsSection>

      <LiveSessionsSettings />

      <SettingsSection
        title="Sharing host"
        description={
          <>
            To open a live sharing session, you must connect to a WAMP server
            which handles syncing your changes with other users. A free one
            should be available for use at {CLOUD_DEFAULT_HOST}, but if
            you&apos;re interested you can host one yourself using the{" "}
            <a href="https://github.com/Kevin-Chant/5e-character-sheets">
              GitHub repository
            </a>
            .
          </>
        }
      >
        <div className="row sharing-host-row">
          <InputField
            type="string"
            value={settings.liveEditHost}
            setValue={(value) => updateSetting("liveEditHost", value)}
          />
          <SidecarHealthCheck host={settings.liveEditHost} />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Live sharing identity"
        description="Your default name and highlight color in live sessions. You can override these for an individual session when you host or join one."
      >
        <IdentityFields />
      </SettingsSection>

      <SettingsSection
        title="Reset"
        description="Restore every setting on every tab to its default, game rules included. Your characters aren't affected."
      >
        <button
          className="btn-secondary"
          onClick={() => {
            if (window.confirm("Reset all settings to their defaults?")) {
              resetSettings();
              resetDefaultIdentity();
            }
          }}
        >
          Reset to defaults
        </button>
      </SettingsSection>
    </div>
  );
}
