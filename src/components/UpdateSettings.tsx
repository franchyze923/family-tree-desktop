import { useEffect, useState } from "react";
import { api, AppInfo, AppSettings, UpdateInfo } from "../lib/api";

/** Version, a "Check now" button and the switch for the start-up check. Lives in the guide. */
export function UpdateSettings({ onUpdateFound, notify }: { onUpdateFound: (u: UpdateInfo) => void; notify: (text: string) => void }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "latest" | "failed">("idle");

  useEffect(() => {
    api.appInfo().then(setInfo).catch(() => {});
    api.appSettings().then(setSettings).catch(() => {});
  }, []);

  const check = async () => {
    setState("checking");
    try {
      const u = await api.checkForUpdates(true);
      if (u) { onUpdateFound(u); notify(`Version ${u.latest} is available. See the strip at the top of the window.`); setState("idle"); }
      else setState("latest");
    } catch {
      setState("failed");
    }
  };
  const toggle = async (enabled: boolean) => {
    try { setSettings(await api.setCheckUpdates(enabled)); } catch { /* leave the box as it was */ }
  };

  return (
    <div className="update-settings">
      <p>
        <span>You are using <strong>version {info?.version ?? "…"}</strong>.</span>
        <button className="btn" onClick={check} disabled={state === "checking"}>{state === "checking" ? "Checking…" : "Check now"}</button>
        {state === "latest" && <span className="muted"> This is the newest version.</span>}
        {state === "failed" && <span className="muted"> Could not reach the download page. Are you online?</span>}
      </p>
      <label className="check">
        <input type="checkbox" checked={settings?.check_updates ?? true} disabled={!settings} onChange={(e) => toggle(e.target.checked)} />
        Look for a new version when the program starts
      </label>
    </div>
  );
}
