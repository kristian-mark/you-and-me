import { useEffect, useState } from "react";
import { attemptLabel, countdownLabel } from "@/lib/breakup-model";
import { cancelPairBreakup, confirmPairBreakup, refusePairBreakup } from "@/lib/breakup-server";
import { useCouple } from "@/lib/couple-store";
import { refreshScreen } from "@/lib/screen-poll";

export function BreakupBanner() {
  const breakup = useCouple((s) => s.breakup);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<"" | "confirm" | "refuse" | "cancel">("");
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);

  useEffect(() => {
    if (!breakup) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [breakup]);

  useEffect(() => {
    const root = document.documentElement;
    if (!breakup) {
      root.removeAttribute("data-breakup");
      root.style.removeProperty("--breakup-banner-h");
      return;
    }
    const node = document.getElementById("breakup-banner");
    const height = node?.offsetHeight ?? 0;
    root.setAttribute("data-breakup", "pending");
    if (height) root.style.setProperty("--breakup-banner-h", `${height}px`);
  });

  if (!breakup) return null;

  const run = (action: "confirm" | "refuse" | "cancel") => {
    setBusy(action);
    setError("");
    const call =
      action === "confirm" ? confirmPairBreakup : action === "refuse" ? refusePairBreakup : cancelPairBreakup;
    void call()
      .then(() => refreshScreen("pair"))
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Не вышло");
      })
      .finally(() => {
        setBusy("");
        setSure(false);
      });
  };

  return (
    <div
      id="breakup-banner"
      className="fixed inset-x-0 top-0 z-[100] border-b border-[#6a3418] bg-[#2a140c] pt-[env(safe-area-inset-top,0px)] text-[#f6e7df]"
    >
      <div className="mx-auto w-full min-w-0 max-w-[60rem] px-3 py-3">
        <p className="text-[13px] font-semibold tracking-wide text-[#f0b08a]">{attemptLabel(breakup.attempt)}</p>
        <p className="mt-1 text-[15px] leading-5 break-words">
          {breakup.mine
            ? "Ты просишь расторгнуть пару. Партнёр может подтвердить или отказаться."
            : "Партнёр просит расторгнуть пару. Можно подтвердить или отказаться."}
        </p>
        <p className="mt-1 text-[13px] break-words text-[#e7c2b0]">
          До решения: {countdownLabel(breakup.deadlineAt, now)}
        </p>
        {error ? <p className="mt-2 text-[13px] break-words text-[#ffb4a8]">{error}</p> : null}
        {breakup.mine ? (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run("cancel")}
            className="mt-3 min-h-11 w-full rounded-full border border-[#f0b08a] px-4 text-[15px] font-semibold break-words disabled:opacity-60"
          >
            {busy === "cancel" ? "Отменяем…" : "Отменить расторжение"}
          </button>
        ) : sure ? (
          <div className="mt-3 flex min-w-0 flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run("confirm")}
              className="min-h-11 min-w-0 flex-1 basis-36 rounded-full bg-[#d45a1f] px-3 text-[15px] font-semibold text-white disabled:opacity-60"
            >
              {busy === "confirm" ? "Расторгаем…" : "Да, расторгнуть"}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setSure(false)}
              className="min-h-11 min-w-0 flex-1 basis-28 rounded-full bg-white/10 px-3 text-[15px] font-semibold"
            >
              Назад
            </button>
          </div>
        ) : (
          <div className="mt-3 flex min-w-0 flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setSure(true)}
              className="min-h-11 min-w-0 flex-1 basis-36 rounded-full bg-[#d45a1f] px-3 text-[15px] font-semibold text-white disabled:opacity-60"
            >
              Подтвердить
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => run("refuse")}
              className="min-h-11 min-w-0 flex-1 basis-36 rounded-full bg-white/10 px-3 text-[15px] font-semibold disabled:opacity-60"
            >
              {busy === "refuse" ? "Отправляем…" : "Отказаться"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
