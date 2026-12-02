import { LockKeyhole } from "lucide-react";

export function MediaLocked({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden px-5 pb-28">
      <button type="button" onClick={onBack} className="min-h-11 pt-5 text-left text-[17px] text-muted">
        ‹ Ещё
      </button>
      <h1 className="mt-5 text-[32px] font-semibold tracking-tight break-words">{title}</h1>
      <div className="mt-8 rounded-[22px] bg-raised px-5 py-8 text-center">
        <LockKeyhole className="mx-auto size-8 text-muted" />
        <p className="mt-4 text-[18px] font-semibold leading-6 break-words">Сейчас закрыто</p>
        <p className="mt-3 text-[15px] leading-6 break-words text-muted">
          Пока висит запрос на расторжение, альбом, фото и общие файлы нельзя ни смотреть, ни добавлять.
          Так ничего не потеряется, пока вы решаете.
        </p>
        <p className="mt-3 text-[15px] leading-6 break-words text-muted">
          Чат, задачи, хотелки и остальные разделы работают. Доступ вернётся, если запрос отменят, от него
          откажутся или выйдет срок.
        </p>
      </div>
    </section>
  );
}
