import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Database, Info, X } from "lucide-react";
import pkg from "../../package.json";
import { isTauriRuntime } from "../lib/tauri-api";
import { t } from "../lib/i18n";
import { useWorkbenchStore } from "../store/workbenchStore";
import { isMacOS } from "../utils/platform";

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

export function AboutModal({ open, onClose }: AboutModalProps) {
  const { theme, language } = useWorkbenchStore();
  const [appVersion, setAppVersion] = useState<string>(pkg.version);

  useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    let active = true;
    void getVersion()
      .then((ver) => {
        if (active && ver) setAppVersion(ver);
      })
      .catch(() => {
        // Keep package.json version fallback
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isMac = isMacOS();
  const isDark = theme === "dark";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-dialog-title"
        className={`flex w-full max-w-[400px] flex-col overflow-hidden border shadow-2xl text-xs ${
          isMac ? "rounded-xl" : "rounded-md"
        } ${
          isDark
            ? "border-[#3a3a3c] bg-[#1e1e20] text-[#f5f5f7]"
            : "border-[#cbd5e1] bg-[#f8f9fb] text-[#1f2329]"
        }`}
      >
        {/* Title Bar */}
        <div
          className={`flex items-center justify-between border-b px-4 ${
            isMac ? "h-10" : "h-9"
          } ${
            isDark
              ? "border-[#333336] bg-[#252528]"
              : isMac
              ? "border-black/10 bg-[#ececed]"
              : "border-[#dcdfe6] bg-white"
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            <Info
              className={`h-4 w-4 ${
                isDark ? "text-[#38bdf8]" : isMac ? "text-[#007aff]" : "text-[#2563eb]"
              }`}
            />
            <span id="about-dialog-title">{t(language, "aboutTitle")}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(language, "close")}
            className={`p-1 transition-colors ${
              isMac ? "rounded-full" : "rounded"
            } ${
              isDark
                ? "text-[#98989d] hover:bg-white/10 hover:text-white"
                : "text-[#6b7280] hover:bg-black/8 hover:text-[#111827]"
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div
          className={`flex flex-col items-center px-6 py-6 text-center ${
            isDark ? "bg-[#1c1c1e]" : "bg-white"
          }`}
        >
          <div
            className={`mb-3 flex h-14 w-14 items-center justify-center shadow-sm ${
              isMac ? "rounded-2xl" : "rounded-xl"
            } ${
              isDark
                ? "bg-[#0ea5e9]/20 text-[#38bdf8] ring-1 ring-[#38bdf8]/30"
                : "bg-[#eff6ff] text-[#2563eb] ring-1 ring-[#bfdbfe]"
            }`}
          >
            <Database className="h-7 w-7" />
          </div>

          <h2 className="text-base font-bold tracking-tight">SqlCraft</h2>
          <p
            className={`mt-1.5 max-w-[300px] text-[11px] leading-relaxed ${
              isDark ? "text-[#a1a1aa]" : "text-[#64748b]"
            }`}
          >
            {t(language, "aboutDescription")}
          </p>

          <div
            className={`mt-5 w-full space-y-2 border p-3 text-left text-[11px] ${
              isMac ? "rounded-xl" : "rounded-lg"
            } ${
              isDark
                ? "border-[#2c2c2e] bg-[#252528]"
                : "border-[#e2e8f0] bg-[#f8fafc]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={isDark ? "text-[#98989d]" : "text-[#64748b]"}>
                {t(language, "versionLabel")}
              </span>
              <span className="font-mono font-semibold">v{appVersion}</span>
            </div>
            <div
              className={`border-t pt-2 flex items-center justify-between gap-2 ${
                isDark ? "border-[#333336]" : "border-[#e2e8f0]"
              }`}
            >
              <span className={isDark ? "text-[#98989d]" : "text-[#64748b]"}>
                {t(language, "copyrightLabel")}
              </span>
              <span className="font-medium">Copyright © 2026 SqlCraft Contributors</span>
            </div>
            <div
              className={`border-t pt-2 flex items-center justify-between gap-2 ${
                isDark ? "border-[#333336]" : "border-[#e2e8f0]"
              }`}
            >
              <span className={isDark ? "text-[#98989d]" : "text-[#64748b]"}>
                {t(language, "licenseLabel")}
              </span>
              <span className="font-medium">Apache-2.0 + Commons Clause 1.0</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className={`flex items-center justify-end border-t px-4 py-2.5 ${
            isDark
              ? "border-[#333336] bg-[#252528]"
              : isMac
              ? "border-black/10 bg-[#f2f2f7]"
              : "border-[#dcdfe6] bg-[#f8f9fb]"
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-1.5 font-medium text-white ${
              isMac
                ? "rounded-lg bg-[#007aff] hover:bg-[#0066cc]"
                : "rounded bg-[#2563eb] hover:bg-[#1d4ed8]"
            }`}
          >
            {t(language, "close")}
          </button>
        </div>
      </div>
    </div>
  );
}
