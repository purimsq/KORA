import { WifiOff, RefreshCw } from "lucide-react";
import { useConnectivity } from "@/hooks/useConnectivity";

interface OnlineStatusProps {
  compact?: boolean;
  showWhenOnline?: boolean;
}

export function OnlineStatus({ compact = false, showWhenOnline = true }: OnlineStatusProps) {
  const { internetOnline, serverReachable, lieFi, reason, checking, recheck } = useConnectivity();

  if (serverReachable && internetOnline) {
    if (!showWhenOnline) return null;
    return (
      <div
        className="flex items-center gap-2 text-xs text-muted-foreground"
        data-testid="online-status"
        title="Internet connected · 3D studio, notes, and KORA AI ready"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-primary" data-testid="icon-online" />
        <span>Online</span>
      </div>
    );
  }

  const label = !serverReachable
    ? "Server offline"
    : lieFi
      ? "No internet"
      : "Offline";

  const tooltip = !serverReachable
    ? "Local KORA backend is unreachable. Restart the app or click to retry."
    : reason === "captive-portal"
      ? "Network requires sign-in (no internet). 3D models, study modes & notes work offline; KORA AI needs internet. Click to re-check."
      : lieFi
        ? "Wi-Fi or mobile data is connected without internet. 3D models, study modes & notes still work offline; KORA AI requires internet. Click to re-check."
        : "Offline mode — 3D models, study modes, search & notes work offline; KORA AI & web search require internet. Click to re-check.";

  return (
    <button
      type="button"
      onClick={() => void recheck()}
      disabled={checking}
      data-testid="online-status"
      title={tooltip}
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium transition-colors ${
        compact ? "px-2.5 py-1 text-[11px]" : "px-2.5 py-1 text-xs"
      } ${
        !serverReachable
          ? "bg-destructive/10 border-destructive/25 text-destructive hover:bg-destructive/15"
          : "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15"
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          !serverReachable ? "bg-destructive" : "bg-amber-500"
        }`}
        data-testid="icon-offline"
      />
      <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
      {!compact && <span>· 3D ready</span>}
      {checking && <RefreshCw className="w-3 h-3 animate-spin opacity-75" aria-hidden="true" />}
    </button>
  );
}
