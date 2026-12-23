import { openUrl } from "@tauri-apps/plugin-opener";
import { api, UpdateInfo } from "../lib/api";
import { Icon } from "./Icons";

/** A quiet strip above the toolbar when a newer release exists on GitHub. */
export function UpdateBanner({ info, onDismiss, onError }: { info: UpdateInfo; onDismiss: () => void; onError: (e: unknown) => void }) {
  const open = (url: string) => openUrl(url).catch(onError);
  const skip = async () => {
    try { await api.skipUpdate(info.latest); onDismiss(); } catch (e) { onError(e); }
  };
  return (
    <div className="update-banner" role="status">
      <Icon name="backup" size="1.2em" />
      <span>
        <strong>Version {info.latest} of Family Tree is available.</strong> You have {info.current}.
        {info.download_url !== info.page_url ? " Download it, close this program and install it over the old one. Your family file is not touched." : ""}
      </span>
      <span className="spacer" />
      <button className="btn primary" onClick={() => open(info.download_url)}>Download</button>
      <button className="btn" onClick={() => open(info.page_url)}>What's new</button>
      <button className="btn link" onClick={onDismiss}>Not now</button>
      <button className="btn link" onClick={skip} title="Do not mention this version again. Later versions will still be offered.">Skip this version</button>
    </div>
  );
}
