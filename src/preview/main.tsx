import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { ControlPanel } from "../components/control/ControlPanel";
import type { AppConfig } from "../types/config";
import { EMPTY_DANMAKU_RECORDING_STATUS } from "../types/recording";
import { PREVIEW_CONFIG } from "./fixtures";
import {
  getPreviewScenario,
  PreviewScenario,
  PreviewScenarioPicker,
  type PreviewScenarioId,
} from "./previewScenarios";
import { ThemeScenarioScope } from "./ThemeScenarioScope";
import "../styles/tailwind.css";
import "../App.css";

let previewConfig = PREVIEW_CONFIG;
let recording = EMPTY_DANMAKU_RECORDING_STATUS;
const chromeExtension = { registration: "missing", files: "absent", folder: "Data/ChromeExtension", version: "1.0.0", backup: null };
mockWindows("control");
mockIPC((command, payload) => {
  if (command === "load_app_config") return previewConfig;
  if (command === "list_system_fonts") return ["Microsoft YaHei UI", "SimSun", "Segoe UI"];
  if (command === "plugin:app|set_app_theme") return null;
  if (command === "auth_get_status") return { isLoggedIn: false };
  if (command === "get_bilibili_room_sessions") return [];
  if (command === "chrome_rooms") return { rooms: [], following: false };
  if (command === "chrome_management") {
    const { action } = payload as { action: string };
    if (action === "register") chromeExtension.registration = "ready";
    if (action === "unregister") chromeExtension.registration = "missing";
    if (action === "updateFiles") chromeExtension.files = "ready";
    return { ...chromeExtension };
  }
  if (command === "get_filter_runtime_status") return { rooms: [] };
  if (command === "set_danmaku_recording_enabled") {
    const { enabled } = payload as { enabled: boolean };
    recording = { ...recording, enabled, state: enabled ? "waiting" : "disabled" };
  }
  if (["get_danmaku_recording_status", "set_danmaku_recording_enabled", "retry_danmaku_recording"].includes(command)) {
    return recording;
  }
  if (command === "open_danmaku_record_dir") return null;
  if (command === "save_app_config") {
    previewConfig = (payload as { config: AppConfig }).config;
    return previewConfig;
  }
  if (command === "get_app_version") return { version: "0.8.0" };
  if (
    ["open_help_window", "show_window", "hide_window", "open_log_dir"].includes(
      command,
    )
  ) {
    return null;
  }
  if (command === "export_diagnostics") {
    return "drift-diagnostics-preview.txt";
  }
  throw new Error(`Preview does not mock command: ${command}`);
}, { shouldMockEvents: true });

function ControlPanelPreview() {
  const [config, setConfig] = useState(PREVIEW_CONFIG);

  return <ControlPanel config={config} onConfigChange={setConfig} />;
}

const selectedScenario = getPreviewScenario(
  new URLSearchParams(location.search).get("scenario"),
);

function changeScenario(scenarioId: PreviewScenarioId) {
  const searchParams = new URLSearchParams(location.search);
  if (scenarioId === "default") {
    searchParams.delete("scenario");
  } else {
    searchParams.set("scenario", scenarioId);
  }
  location.search = searchParams.toString();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <div>
      <PreviewScenarioPicker
        onScenarioChange={changeScenario}
        selectedScenarioId={selectedScenario.id}
      />
      {selectedScenario.id === "default" ? (
        <ThemeScenarioScope theme="dark">
          <ControlPanelPreview />
        </ThemeScenarioScope>
      ) : (
        <PreviewScenario scenarioId={selectedScenario.id} />
      )}
    </div>
  </React.StrictMode>,
);
