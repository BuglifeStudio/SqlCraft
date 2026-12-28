import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

export interface ContextMenuItem {
  id: string;
  label?: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  children?: ContextMenuItem[];
  onClick?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  // Keep menu inside viewport
  const left = Math.min(x, Math.max(8, window.innerWidth - 220));
  const top = Math.min(y, Math.max(8, window.innerHeight - items.length * 28 - 16));
  const openSubmenuLeft = left + 200 + 180 > window.innerWidth;

  return (
    <div
      ref={menuRef}
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 min-w-[200px] rounded border border-[#cbd5e1] bg-white py-1 shadow-xl text-[11px] text-[#1f2329]"
    >
      {items.map((item) => {
        if (item.divider) {
          return <div key={item.id} className="my-1 border-t border-[#e5e7eb]" />;
        }

        const hasChildren = Boolean(item.children && item.children.length > 0);
        const isSubmenuOpen = hasChildren && openSubmenuId === item.id;

        return (
          <div
            key={item.id}
            className="relative"
            onMouseEnter={() => {
              if (hasChildren && !item.disabled) {
                setOpenSubmenuId(item.id);
              } else {
                setOpenSubmenuId(null);
              }
            }}
          >
            <button
              type="button"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                if (hasChildren) {
                  setOpenSubmenuId(isSubmenuOpen ? null : item.id);
                  return;
                }
                item.onClick?.();
                onClose();
              }}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition ${
                item.disabled
                  ? "cursor-not-allowed text-[#9ca3af]"
                  : item.danger
                  ? "text-[#dc2626] hover:bg-[#fef2f2]"
                  : isSubmenuOpen
                  ? "bg-[#eff6ff] text-[#1d4ed8]"
                  : "hover:bg-[#eff6ff] hover:text-[#1d4ed8]"
              }`}
            >
              <span className="flex h-3.5 w-3.5 items-center justify-center flex-shrink-0">
                {item.icon}
              </span>
              <span className="flex-1 truncate">{item.label}</span>
              {hasChildren && (
                <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 opacity-70" />
              )}
            </button>

            {isSubmenuOpen && item.children && (
              <div
                style={
                  openSubmenuLeft
                    ? { right: "100%", top: -4, marginRight: 2 }
                    : { left: "100%", top: -4, marginLeft: 2 }
                }
                className="absolute z-50 min-w-[160px] rounded border border-[#cbd5e1] bg-white py-1 shadow-xl text-[11px] text-[#1f2329]"
              >
                {item.children.map((child) => {
                  if (child.divider) {
                    return <div key={child.id} className="my-1 border-t border-[#e5e7eb]" />;
                  }
                  return (
                    <button
                      key={child.id}
                      type="button"
                      disabled={child.disabled}
                      onClick={() => {
                        if (child.disabled) return;
                        child.onClick?.();
                        onClose();
                      }}
                      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition ${
                        child.disabled
                          ? "cursor-not-allowed text-[#9ca3af]"
                          : child.danger
                          ? "text-[#dc2626] hover:bg-[#fef2f2]"
                          : "hover:bg-[#eff6ff] hover:text-[#1d4ed8]"
                      }`}
                    >
                      {child.icon && (
                        <span className="flex h-3.5 w-3.5 items-center justify-center flex-shrink-0">
                          {child.icon}
                        </span>
                      )}
                      <span className="truncate">{child.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
