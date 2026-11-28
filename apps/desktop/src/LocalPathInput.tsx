import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export default function LocalPathInput({
  kind,
  label,
  value,
  onChange,
  onError,
}: {
  kind: string;
  label: string;
  value: string;
  onChange: (path: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <label>
      {label}
      <div className="mvp-path-picker">
        <input
          readOnly
          value={value}
          title={value}
          placeholder="点击选择本地文件"
          aria-label={label}
        />
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              if (!isTauri()) throw Error("请在桌面控制台中选择本地文件。");
              const path = await invoke<string | null>("pick_local_path", {
                kind,
              });
              if (path) onChange(path);
            } catch (error) {
              onError((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "选择中…" : kind === "root" ? "选择目录" : "选择文件"}
        </button>
      </div>
    </label>
  );
}
