import { useEffect, useLayoutEffect, useState } from "react";
import { attemptLabel, breakupErrorText, countdownLabel } from "@/lib/breakup-model";
import { cancelPairBreakup, confirmPairBreakup, refusePairBreakup } from "@/lib/breakup-server";
import { useCouple } from "@/lib/couple-store";
import { refreshScreen } from "@/lib/screen-poll";

function readBannerHeight() {
  return document.getElementById("breakup-banner")?.offsetHeight ?? 0;
}

export function useBreakupInset() {
  const breakup = useCouple((s) => s.breakup);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!breakup) {
      setHeight(0);
      return;
    }
    const apply = () => setHeight(readBannerHeight());
    apply();
    const node = document.getElementById("breakup-banner");
    if (!node) return;
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, [breakup]);
  return height;
}

export function BreakupBanner() {
  const breakup = useCouple((s) => s.breakup);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<"" | "confirm" | "refuse" | "cancel">("");
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);
  const lastChance = Boolean(breakup && !breakup.mine && breakup.attempt >= 3);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!breakup) {
      root.removeAttribute("data-breakup");
      root.style.removeProperty("--breakup-banner-h");
      return;
    }
    const apply = () => {
      const height = readBannerHeight();
      root.setAttribute("data-breakup", "pending");
      if (height) root.style.setProperty("--breakup-banner-h", `${height}px`);
    };
    apply();
    const node = document.getElementById("breakup-banner");
    if (!node) return;
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, [breakup, sure, error, lastChance]);

  useEffect(() => {
    if (!breakup) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [breakup?.deadlineAt]);

  if (!breakup) return null;

  const run = (action: "confirm" | "refuse" | "cancel") => {
    setBusy(action);
    setError("");
    const call =
      action === "confirm" ? confirmPairBreakup : action === "refuse" ? refusePairBreakup : cancelPairBreakup;
    void call()
      .then(() => refreshScreen("pair"))
      .catch((err: unknown) => {
        setError(breakupErrorText(err instanceof Error ? err.message : "Не вышло"));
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
        {lastChance ? (
          <p className="mt-2 text-[14px] leading-5 break-words text-[#ffd0b8]">
            Это последняя попытка. Если отказаться или ничего не делать до срока, пара расторгнется сама.
          </p>
        ) : null}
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
          <div className="mt-3">
            {lastChance ? (
              <p className="mb-2 text-[14px] leading-5 break-words text-[#ffd0b8]">
                Подтверждение расторгнет пару сразу. Отказ тоже: это третья попытка, и пара распадётся сама.
              </p>
            ) : (
              <p className="mb-2 text-[14px] leading-5 break-words text-[#ffd0b8]">
                Подтверждение расторгнет пару сразу. Отказ оставит её и засчитает попытку.
              </p>
            )}
          <div className="flex min-w-0 flex-wrap gap-2">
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
