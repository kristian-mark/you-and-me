import { useState } from "react";
import { SheetHeader } from "@/components/sheet-header";
import { breakupErrorText } from "@/lib/breakup-model";
import { requestPairBreakup } from "@/lib/breakup-server";
import { refreshScreen } from "@/lib/screen-poll";

export function LeavePairConfirm({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <section className="fixed inset-0 z-[90] flex h-dvh min-h-0 flex-col overflow-x-hidden overflow-y-auto bg-bg px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <SheetHeader title="Расторгнуть пару" onCancel={onCancel} cancelLabel="Отмена" flush />
      <p className="mt-2 text-[16px] leading-6 break-words">
        Это не сразу. Партнёр получит 24 часа, чтобы подтвердить или отказаться.
      </p>
      <p className="mt-3 text-[14px] leading-5 break-words text-muted">
        Если откажется или промолчит, попытка сгорает. Следующую можно начать только через сутки.
        После третьей неудачной попытки пара расторгнется сама, уже без согласия.
      </p>
      <p className="mt-3 text-[14px] leading-5 break-words text-muted">
        Пока запрос висит, альбом, фото и файлы закрыты у обоих. Чат и остальные разделы работают.
        Запрос можно отменить в любой момент. Если пара всё же распадётся, данные хранятся 30 дней и
        их можно вернуть, когда нажмут оба.
      </p>
      {error ? <p className="mt-3 text-sm break-words text-[#e07a72]">{error}</p> : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError("");
          void requestPairBreakup()
            .then(() => refreshScreen("pair"))
            .then(() => onCancel())
            .catch((err: unknown) => {
              setBusy(false);
              setError(breakupErrorText(err instanceof Error ? err.message : "Не вышло отправить запрос"));
            });
        }}
        className="mt-auto min-h-11 w-full rounded-full bg-[#d45a1f] px-4 py-4 text-[17px] font-semibold break-words text-white disabled:opacity-60"
      >
        {busy ? "Отправляем…" : "Расторгнуть пару"}
      </button>
    </section>
  );
}
