import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, X } from "lucide-react";

export type ForeignKeyCheckMode = "default" | "enable" | "disable";

interface TableDangerConfirmModalProps {
  kind: "empty" | "truncate" | "drop";
  tableName: string;
  language: "en" | "zh-TW";
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (fkCheck: ForeignKeyCheckMode) => void;
}

export function TableDangerConfirmModal({
  kind,
  tableName,
  language,
  submitting,
  error,
  onCancel,
  onConfirm,
}: TableDangerConfirmModalProps) {
  const isEn = language === "en";
  const [fkCheck, setFkCheck] = useState<ForeignKeyCheckMode>("default");
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    setFkCheck("default");
    setAcknowledged(false);
  }, [kind, tableName]);

  const title =
    kind === "empty"
      ? isEn
        ? "Confirm Empty"
        : "確認清空"
      : kind === "truncate"
      ? isEn
        ? "Confirm Truncate"
        : "確認截斷"
      : isEn
      ? "Confirm Delete"
      : "確認刪除";

  const message =
    kind === "empty"
      ? isEn
        ? `Are you sure you want to empty "${tableName}"?`
        : `你確定要清空 "${tableName}" 嗎？`
      : kind === "truncate"
      ? isEn
        ? `Are you sure you want to truncate "${tableName}"?`
        : `你確定要截斷 "${tableName}" 嗎？`
      : isEn
      ? `Are you sure you want to delete "${tableName}"?`
      : `你確定要刪除 "${tableName}" 嗎？`;

  const actionLabel =
    kind === "empty"
      ? isEn
        ? "Empty"
        : "清空"
      : kind === "truncate"
      ? isEn
        ? "Truncate"
        : "截斷"
      : isEn
      ? "Delete"
      : "刪除";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
      <div className="w-full max-w-[380px] rounded-md border border-[#cbd5e1] bg-white shadow-2xl text-xs text-[#1f2329]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#e2e8f0] px-4 py-2.5">
          <span className="font-semibold text-[12px]">{title}</span>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded p-1 opacity-70 hover:bg-black/10 hover:opacity-100 disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-8 w-8 flex-shrink-0 fill-[#facc15] text-[#1f2329]" />
            <div className="min-w-0 flex-1 space-y-3 pt-0.5">
              <p className="text-[12px] leading-snug break-words">{message}</p>
              <div className="flex items-center gap-2">
                <span className="whitespace-nowrap text-[11px]">
                  {isEn ? "Foreign Key Check:" : "外部索引鍵檢查:"}
                </span>
                <select
                  disabled={submitting}
                  value={fkCheck}
                  onChange={(e) => setFkCheck(e.target.value as ForeignKeyCheckMode)}
                  className="h-7 flex-1 rounded border border-[#cbd5e1] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]"
                >
                  <option value="default">{isEn ? "Default" : "預設"}</option>
                  <option value="enable">{isEn ? "Enable" : "啟用"}</option>
                  <option value="disable">{isEn ? "Disable" : "停用"}</option>
                </select>
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-center gap-2 select-none pt-1">
            <input
              type="checkbox"
              disabled={submitting}
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            <span className="text-[11px]">
              {isEn
                ? "I understand that this action is permanent and cannot be undone."
                : "我明白這一行動是永久性的，不能復原"}
            </span>
          </label>

          {error && (
            <div className="rounded border border-[#fecaca] bg-[#fef2f2] px-2.5 py-2 font-mono text-[11px] text-[#991b1b] break-all">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={!acknowledged || submitting}
              onClick={() => onConfirm(fkCheck)}
              className="flex h-7 min-w-[84px] items-center justify-center gap-1.5 rounded border border-[#dc2626] bg-[#dc2626] px-4 font-medium text-white hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:border-[#cbd5e1] disabled:bg-[#f1f5f9] disabled:text-[#94a3b8]"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{actionLabel}</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="h-7 min-w-[84px] rounded border border-[#cbd5e1] bg-white px-4 hover:bg-[#f1f5f9] disabled:opacity-45"
            >
              {isEn ? "Cancel" : "取消"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
