import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ApiTestStep } from "../../components/control/DiagnosticsSettings";

export function useDiagnosticsPanel(defaultRoomId: string) {
  const [roomEdit, setRoomEdit] = useState<string | null>(null);
  const diagnosticRoomId = roomEdit ?? defaultRoomId;
  const [apiTestSteps, setApiTestSteps] = useState<ApiTestStep[]>([]);
  const [apiTestError, setApiTestError] = useState("");
  const [isApiTesting, setIsApiTesting] = useState(false);
  const [expandedApiStepKey, setExpandedApiStepKey] = useState<string | null>(
    null,
  );

  function setDiagnosticRoomId(value: string) {
    setRoomEdit(value);
    setApiTestError("");
    setApiTestSteps([]);
    setExpandedApiStepKey(null);
  }

  async function testApi() {
    if (isApiTesting) return;
    const value = diagnosticRoomId.trim();
    setRoomEdit(value);
    const numericRoomId = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(numericRoomId) || numericRoomId <= 0) {
      setApiTestError("请输入有效的直播间房间号");
      setApiTestSteps([]);
      return;
    }

    setApiTestError("");
    setApiTestSteps([]);
    setExpandedApiStepKey(null);
    setIsApiTesting(true);
    try {
      const steps = await invoke<ApiTestStep[]>("test_bilibili_api", {
        roomId: numericRoomId,
      });
      setApiTestSteps(steps);
    } catch (error) {
      setApiTestError(String(error));
    } finally {
      setIsApiTesting(false);
    }
  }

  return {
    diagnosticRoomId,
    setDiagnosticRoomId,
    apiTestError,
    apiTestSteps,
    expandedApiStepKey,
    isApiTesting,
    setExpandedApiStepKey,
    testApi,
  };
}
