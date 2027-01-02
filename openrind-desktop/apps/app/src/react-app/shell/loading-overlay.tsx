/** @jsxImportSource react */
import type { CSSProperties } from "react";
import {
  ArrowUp,
  ChevronDown,
  Paperclip,
  Plus,
  Settings2,
  Share2,
  Video,
} from "lucide-react";
import { Button } from "../design-system/button";
import { useBootState, useBootOverlayVisible } from "./boot-state";
import { OwDotTicker } from "./dot-ticker";

function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <div className={`ow-boot-skeleton ${className}`} style={style} />;
}

export function LoadingOverlay() {
  const visible = useBootOverlayVisible();
  const { phase, message, error } = useBootState();

  if (!visible) return null;

  const fading = phase === "ready";

  return (
    <div
      className={`pointer-events-auto fixed inset-0 z-[1000] overflow-hidden bg-[var(--dls-app-bg)] text-dls-text transition-opacity duration-[160ms] ${
        fading ? "opacity-0" : "opacity-100"
      }`}
      aria-live="polite"
      aria-busy={!fading}
      role="status"
    >
      <div className="flex h-full min-h-0 gap-3 p-3 sm:gap-4 sm:p-4">
        <aside
          aria-hidden="true"
          className="hidden min-h-0 w-[240px] shrink-0 flex-col overflow-hidden rounded-[24px] border border-dls-border bg-dls-sidebar shadow-[var(--dls-shell-shadow)] lg:flex xl:w-[260px]"
        >
          <div className="shrink-0 px-3 pb-1 pt-3">
            <div className="flex h-9 items-center gap-1 rounded-full border border-dls-border bg-dls-hover/40 p-1">
              <div className="flex h-7 flex-1 items-center justify-center rounded-full px-3">
                <Skeleton className="h-2 w-12" />
              </div>
              <div className="flex h-7 flex-1 items-center justify-center rounded-full bg-dls-hover px-3">
                <Skeleton className="h-2 w-16" />
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 px-3 pb-4 pt-4">
            <div className="flex items-center gap-3 px-2 py-2.5">
              <span className="h-5 w-5 shrink-0 rounded-full bg-orange-9/80" />
              <Skeleton className="h-2.5 w-24" />
              <ChevronDown className="ml-auto h-3 w-3 text-gray-8" />
            </div>
            <div className="mt-2 space-y-2">
              {["72%", "58%", "66%"].map((width, index) => (
                <div
                  key={width}
                  className={`rounded-[15px] border px-3 py-3 ${
                    index === 0
                      ? "border-dls-border bg-dls-hover/60"
                      : "border-transparent"
                  }`}
                >
                  <Skeleton className="h-2.5" style={{ width }} />
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gray-7" />
                    <Skeleton className="h-2 w-20" />
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-5 flex items-center gap-3 px-2 py-2.5">
              <span className="h-5 w-5 shrink-0 rounded-full bg-blue-9/60" />
              <Skeleton className="h-2.5 w-20" />
            </div>
            <div className="mt-1 flex items-center gap-3 px-2 py-2.5">
              <span className="h-5 w-5 shrink-0 rounded-full bg-green-9/50" />
              <Skeleton className="h-2.5 w-16" />
            </div>
          </div>

          <div className="mt-auto border-t border-dls-border/80 px-3 pb-4 pt-3">
            <div className="flex h-10 items-center justify-center gap-2 rounded-[18px] border border-dls-border bg-dls-surface shadow-[var(--dls-card-shadow)]">
              <Plus className="h-3.5 w-3.5 text-gray-8" />
              <Skeleton className="h-2 w-20" />
            </div>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[24px] border border-dls-border bg-dls-surface shadow-[var(--dls-shell-shadow)]">
          <header
            aria-hidden="true"
            className="flex h-12 shrink-0 items-center justify-between border-b border-dls-border px-4 md:px-6"
          >
            <div className="flex items-center gap-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="hidden h-2.5 w-16 sm:block" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-7 w-16 rounded-full" />
              <Skeleton className="h-7 w-7 rounded-full" />
            </div>
          </header>

          <div className="relative min-h-0 flex-1">
            {error ? (
              <div className="flex h-full items-center justify-center p-6">
                <div className="w-full max-w-md rounded-[24px] border border-dls-border bg-dls-sidebar p-6 shadow-[var(--dls-card-shadow)]">
                  <div className="mb-4 h-2 w-2 rounded-full bg-red-9" />
                  <h2 className="text-base font-semibold text-dls-text">
                    {message || "Something went wrong"}
                  </h2>
                  <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-6 text-dls-secondary">
                    {error}
                  </p>
                  <Button
                    variant="outline"
                    className="mt-5 px-4 py-2 text-xs"
                    onClick={() => window.location.reload()}
                  >
                    Try again
                  </Button>
                </div>
              </div>
            ) : (
              <div
                aria-hidden="true"
                className="mx-auto flex h-full w-full max-w-[780px] flex-col px-6 pb-6 pt-8 sm:px-10 sm:pt-10"
              >
                <div className="ml-auto w-[68%] max-w-[360px] rounded-[20px] rounded-br-md border border-dls-border/70 bg-dls-hover/40 p-4">
                  <Skeleton className="h-2.5 w-full" />
                  <Skeleton className="mt-2.5 h-2.5 w-3/5" />
                </div>

                <div className="mt-8 flex gap-3.5">
                  <Skeleton className="h-8 w-8 shrink-0 rounded-[10px]" />
                  <div className="min-w-0 flex-1 pt-1">
                    <Skeleton className="h-2.5 w-24" />
                    <div className="mt-4 space-y-2.5">
                      <Skeleton className="h-2.5 w-full" />
                      <Skeleton className="h-2.5 w-[92%]" />
                      <Skeleton className="h-2.5 w-[64%]" />
                    </div>
                    <div className="mt-5 rounded-[16px] border border-dls-border/80 bg-dls-hover/25 p-4">
                      <div className="flex items-center gap-2.5">
                        <Skeleton className="h-5 w-5 rounded-md" />
                        <Skeleton className="h-2.5 w-32" />
                        <Skeleton className="ml-auto h-2 w-10" />
                      </div>
                      <div className="mt-4 space-y-2 border-t border-dls-border/60 pt-3">
                        <Skeleton className="h-2 w-[78%]" />
                        <Skeleton className="h-2 w-[54%]" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-auto pt-8">
                  <div className="rounded-[20px] border border-dls-border bg-dls-sidebar/60 p-4 shadow-[var(--dls-card-shadow)]">
                    <Skeleton className="h-2.5 w-[46%]" />
                    <div className="mt-5 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full border border-dls-border">
                          <Paperclip className="h-3 w-3 text-gray-8" />
                        </div>
                        <Skeleton className="h-7 w-20 rounded-full" />
                      </div>
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-dls-hover">
                        <ArrowUp className="h-3.5 w-3.5 text-gray-8" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <footer className="flex h-10 shrink-0 items-center justify-between gap-4 border-t border-dls-border px-4 md:px-5">
            <div className="flex min-w-0 items-center gap-3">
              {error ? (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-9" aria-hidden="true" />
              ) : (
                <OwDotTicker size="sm" count={5} />
              )}
              <span className="truncate text-[11px] text-dls-secondary">
                {message || "Preparing workspace"}
              </span>
            </div>
            <div aria-hidden="true" className="hidden shrink-0 items-center gap-4 text-gray-8 sm:flex">
              <Share2 className="h-3.5 w-3.5" />
              <Video className="h-3.5 w-3.5" />
              <Settings2 className="h-3.5 w-3.5" />
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
