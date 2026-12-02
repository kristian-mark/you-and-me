import { useState } from "react";
import { SheetHeader } from "@/components/sheet-header";
import { leaveSharedPair } from "@/lib/leave-pair";

export function LeavePairConfirm({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <section className="fixed inset-0 z-[90] flex h-dvh min-h-0 flex-col overflow-y-auto bg-bg px-4 pt-2 pb-8">
      <SheetHeader title="Выйти из пары" onCancel={onCancel} cancelLabel="Отмена" flush />
      <p className="mt-2 text-[16px] leading-6 break-words">
        Пара распадётся для обоих, и все общие данные удалятся навсегда.
      </p>
      <p className="mt-3 text-[14px] leading-5 break-words text-muted">
        Задачи, хотелки, чат, альбом, игры и вопрос дня исчезнут у двоих. Связаться снова можно
        новым кодом.
      </p>
      {error ? <p className="mt-3 text-sm break-words text-[#e07a72]">{error}</p> : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError("");
          void leaveSharedPair()
            .then(() => onCancel())
            .catch(() => {
              setBusy(false);
              setError("Не вышло выйти из пары. Попробуй ещё раз.");
            });
        }}
        className="mt-auto min-h-11 w-full rounded-full bg-[#d45a1f] px-4 py-4 text-[17px] font-semibold text-white disabled:opacity-60"
      >
        Выйти из пары
      </button>
    </section>
  );
}
