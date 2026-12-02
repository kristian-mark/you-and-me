import { useEffect, useRef, useState } from "react";
import { ActivityBell, ActivityFloat } from "@/components/activity-bell";
import { BreakupBanner } from "@/components/breakup-banner";
import { DatePicker } from "@/components/date-picker";
import { PairCode } from "@/components/pair-code";
import { LoginNotice } from "@/components/login-notice";
import {
  CalendarScreen,
  ListsScreen,
  MoreScreen,
  TasksScreen,
  WishesScreen,
} from "@/components/screens";
import { TabBar } from "@/components/ui/shell";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { authEnabled, signOut } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useCouple } from "@/lib/couple-store";
import { compressPhotoData } from "@/lib/compress-photo";
import { formatRuDay } from "@/lib/dates";
import {
  DEMO_ANNIVERSARY,
  FALLBACK_MY_NAME,
  FALLBACK_PARTNER_NAME,
  profileName,
  togetherDay,
} from "@/lib/pair-identity";
import {
  markTaskSynced,
  markWishSynced,
  refreshPairTasks,
  refreshPairWishes,
  resetSyncMarks,
  taskNeedsUpload,
  taskSyncKey,
  wishNeedsUpload,
  wishSyncKey,
} from "@/lib/pair-live";
import {
  PARTNER_LEFT_MESSAGE,
  absorbUnpaired,
  endLocalPair,
  looksPaired,
  watchPairEnd,
} from "@/lib/pair-end";
import {
  getMyPair,
  joinByInvite,
  saveMyProfile,
  savePairPlan,
  saveTogetherSince,
  type PairProfile,
} from "@/lib/pair-server";
import { refreshPairShared } from "@/lib/shared-live";
import { restorePair } from "@/lib/breakup-server";
import { savePairTask } from "@/lib/pair-tasks";
import { packWish, savePairWish } from "@/lib/pair-wishes";
import { refreshCoupleQuiz } from "@/lib/quiz-live";
import { activityResultIsStale, activityStamp } from "@/lib/activity-gate";
import { ACTIVITY_POLL_MS, noticeDraft, selectActivity, visibleSection, withoutSection } from "@/lib/activity-model";
import { breakupErrorText, dissolveNotice, isBreakupLockedError } from "@/lib/breakup-model";
import { refreshPairCapsules } from "@/lib/capsule-live";
import { getPairActivity, markActivitySection } from "@/lib/activity-server";
import { CHAT_BADGE_POLL_MS } from "@/lib/chat-model";
import { getChatBadge } from "@/lib/chat-server";
import {
  LIST_POLL_MS,
  PAIR_POLL_MS,
  PAIR_WAIT_POLL_MS,
  refreshScreen,
  setPollErrorGuard,
  useScreenPoll,
} from "@/lib/screen-poll";

setPollErrorGuard((error) => absorbUnpaired(error) || isBreakupLockedError(error));

function withoutPartner(profile: PairProfile): PairProfile {
  return {
    ...profile,
    partner: null,
    pairId: null,
    seat: null,
    pairedAt: null,
    togetherSince: null,
  };
}

export function CoupleApp() {
  return <PairGate />;
}

function PairGate() {
  const { user, isPending } = useCurrentUserState();
  const applyCoupleIdentity = useCouple((s) => s.applyCoupleIdentity);
  const setPairUsers = useCouple((s) => s.setPairUsers);
  const applyPairSession = useCouple((s) => s.applyPairSession);
  const partnerArrived = useCouple((s) => s.partnerArrived);
  const [profile, setProfile] = useState<PairProfile | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [checkingArchive, setCheckingArchive] = useState(false);
  const serverUnpaired = useRef(false);
  const pairEpoch = useRef(0);
  const pushedAnniversary = useRef("");
  const pushedEmail = useRef("");
  const pushedWedding = useRef("");

  // Names and dates are slow. A dissolved pair is also reported by the faster
  // activity, chat, and list polls, which answer `not_paired`.
  const waitingForPartner = Boolean(profile && !profile.partner);
  const canPollProfile = !needsLogin && !(authEnabled && isPending);

  useEffect(() => {
    return watchPairEnd((reason) => {
      pairEpoch.current += 1;
      resetSyncMarks();
      setProfile((current) =>
        current?.partner || current?.pairId ? withoutPartner(current) : current,
      );
      if (reason === "partner") {
        setNotice("");
        setCheckingArchive(true);
      }
      void refreshScreen("pair");
    });
  }, []);

  useEffect(() => {
    const dropStale = () => {
      if (!serverUnpaired.current || !looksPaired(useCouple.getState())) return;
      endLocalPair("partner");
      setNotice(PARTNER_LEFT_MESSAGE);
    };
    const unsub = useCouple.persist.onFinishHydration(dropStale);
    if (useCouple.persist.hasHydrated()) dropStale();
    return unsub;
  }, []);

  useScreenPoll(
    "pair",
    canPollProfile,
    waitingForPartner ? PAIR_WAIT_POLL_MS : PAIR_POLL_MS,
    async () => {
      try {
        const epoch = pairEpoch.current;
        const next = await getMyPair();
        if (epoch !== pairEpoch.current) return;
        if (useCouple.getState().claimAccount(next.userId) === "drop") resetSyncMarks();
        setProfile(next);
        setNeedsLogin(false);
        setError("");
        const mine = profileName(
          next.displayName,
          next.handle ?? next.email ?? user?.primaryEmail ?? null,
          FALLBACK_MY_NAME,
        );
        const partner = profileName(
          next.partner?.displayName,
          next.partner?.handle ?? null,
          FALLBACK_PARTNER_NAME,
        );
        const localAnniversary = useCouple.getState().anniversaryDate;
        applyCoupleIdentity({
          myName: mine,
          partnerName: partner,
          pairedAt: next.pairedAt,
          togetherSince: next.togetherSince,
        });
        if (
          useCouple.getState().localOwnerId === next.userId &&
          next.pairId &&
          !next.togetherSince &&
          localAnniversary &&
          localAnniversary !== DEMO_ANNIVERSARY &&
          togetherDay(localAnniversary, null) &&
          pushedAnniversary.current !== localAnniversary
        ) {
          pushedAnniversary.current = localAnniversary;
          void saveTogetherSince({ data: localAnniversary }).catch(() => undefined);
        }
        const email = user?.primaryEmail;
        if (!next.email && email && pushedEmail.current !== email) {
          pushedEmail.current = email;
          void saveMyProfile({ data: { email } }).catch(() => undefined);
        }
        const stalePair = looksPaired(useCouple.getState());
        setPairUsers(next.userId, next.partner?.userId ?? null);
        applyPairSession({
          pairId: next.pairId,
          seat: next.seat,
          inviteCode: next.inviteCode,
          myBirthday: next.birthday,
          partnerBirthday: next.partner?.birthday ?? null,
          myColor: next.color,
          partnerColor: next.partner?.color ?? null,
        });
        serverUnpaired.current = !next.partner;
        if (next.partner) {
          setCheckingArchive(false);
          setNotice("");
          useCouple.setState({ breakup: next.breakup, archive: next.archive });
          if (next.gettingMarried || next.weddingDate) {
            useCouple.getState().setGettingMarried(next.gettingMarried, next.weddingDate ?? "");
          } else if (
            (useCouple.getState().gettingMarried || useCouple.getState().weddingDate) &&
            pushedWedding.current !== next.pairId
          ) {
            pushedWedding.current = next.pairId ?? "";
            void savePairPlan({
              data: {
                gettingMarried: useCouple.getState().gettingMarried,
                weddingDate: useCouple.getState().weddingDate || null,
              },
            }).catch(() => undefined);
          }
          partnerArrived();
          void refreshCoupleQuiz().catch((quizError: unknown) => {
            absorbUnpaired(quizError);
          });
        } else if (stalePair) {
          endLocalPair("partner");
          useCouple.setState({ archive: next.archive });
          setCheckingArchive(false);
          setNotice(next.archive ? dissolveNotice(next.archive.reason) : PARTNER_LEFT_MESSAGE);
        } else {
          useCouple.setState({ breakup: null, archive: next.archive });
          setCheckingArchive(false);
          if (next.archive) setNotice(dissolveNotice(next.archive.reason));
        }
        if (!next.partner && next.notice && !useCouple.getState().seenNoticeIds.includes(next.notice.id)) {
          const draft = noticeDraft({
            id: next.notice.id,
            actor_user_id: next.notice.actorId,
            kind: next.notice.kind,
            created_at: next.notice.at,
            title: next.notice.title,
          });
          if (draft) useCouple.getState().setActivity(selectActivity(next.userId, [draft], []));
        }
      } catch (err) {
        const raw = err instanceof Error ? err.message : "Облако не ответило";
        if (/unauthor/i.test(raw)) {
          setNeedsLogin(true);
          if (authEnabled) void signOut("/login").catch(() => undefined);
          return;
        }
        setCheckingArchive(false);
        setError(raw);
        throw err;
      }
    },
  );

  if (authEnabled && isPending) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center text-muted">
        <p>Собираем профиль…</p>
      </main>
    );
  }
  if (needsLogin || (authEnabled && !user)) return <RedirectToSignIn />;

  if (!profile) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center text-muted">
        <div>
          <p>{error || "Собираем профиль…"}</p>
          {error ? (
            <button
              type="button"
              className="mt-4 text-cream"
              onClick={() => void refreshScreen("pair")}
            >
              Ещё раз
            </button>
          ) : null}
        </div>
      </main>
    );
  }

  if (!profile.partner && checkingArchive) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center text-muted">
        <p className="max-w-sm text-[16px] leading-6 break-words">Смотрим, что случилось с парой…</p>
      </main>
    );
  }

  if (!profile.partner) {
    return (
      <InviteScreen
        profile={profile}
        error={error}
        notice={notice}
        onJoin={async (code) => {
          setError("");
          pairEpoch.current += 1;
          try {
            const next = await joinByInvite({ data: code });
            setProfile(next);
            if (next.partner) {
              serverUnpaired.current = false;
              setNotice("");
              setPairUsers(next.userId, next.partner.userId);
              applyPairSession({
                pairId: next.pairId,
                seat: next.seat,
                inviteCode: next.inviteCode,
                myBirthday: next.birthday,
                partnerBirthday: next.partner.birthday,
                myColor: next.color,
                partnerColor: next.partner.color,
              });
              partnerArrived();
            }
          } catch (err) {
            setError(
              err instanceof Error && /unauthor/i.test(err.message)
                ? "Сессия слетела — войди снова"
                : err instanceof Error
                  ? err.message
                  : "Не вышло",
            );
          }
        }}
      />
    );
  }

  return <AppShell />;
}

function InviteScreen({
  profile,
  error,
  notice,
  onJoin,
}: {
  profile: PairProfile;
  error: string;
  notice: string;
  onJoin: (code: string) => Promise<void>;
}) {
  const setMyBirthday = useCouple((s) => s.setMyBirthday);
  const [code, setCode] = useState("");
  const [birthday, setBirthday] = useState(profile.birthday ?? "");
  const [pick, setPick] = useState(false);
  const pretty = birthday ? formatRuDay(birthday, "long") : "Выбрать дату";

  return (
    <main className="app-frame safe-pad flex min-h-dvh min-w-0 flex-col overflow-x-hidden px-5 pt-12 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <LoginNotice className="pt-3" />
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h1 className="min-w-0 text-[34px] font-semibold tracking-tight">Мы</h1>
        <ActivityBell />
      </div>
      {profile.archive ? <RecoveryCard archive={profile.archive} onDone={() => void refreshScreen("pair")} /> : null}
      <div className="mt-8">
        <PairCode code={profile.inviteCode} label="Твой код навсегда" size="lg" framed={false} />
      </div>
      <p className="mt-3 text-[15px] leading-6 text-muted">
        Партнёр входит в свой аккаунт и вводит этот код. В паре только двое.
      </p>
      {notice ? (
        <p
          className="mt-4 rounded-[22px] bg-raised px-4 py-3 text-[15px] leading-5 break-words"
          role="status"
        >
          {notice}
        </p>
      ) : null}
      <p className="mt-8 text-[13px] text-muted">День рождения</p>
      <button
        type="button"
        onClick={() => setPick(true)}
        className="mt-2 flex h-14 items-center justify-between rounded-[22px] bg-raised px-4 text-left"
      >
        <span className={birthday ? "text-[17px]" : "text-[17px] text-muted"}>{pretty}</span>
        <span className="text-muted">›</span>
      </button>
      <input
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        placeholder="Код партнёра"
        className="mt-3 h-14 rounded-[22px] bg-raised px-4 text-[17px] outline-none placeholder:text-muted"
      />
      {error ? <p className="mt-3 text-sm text-[#e07a72]">{error}</p> : null}
      <button
        type="button"
        onClick={() => {
          if (birthday) setMyBirthday(birthday);
          if (birthday) void saveMyProfile({ data: { birthday } });
          void onJoin(code);
        }}
        className="mt-6 h-14 rounded-full bg-cream text-[17px] font-semibold text-cream-fg"
      >
        Соединиться
      </button>
      {pick ? (
        <DatePicker
          mode="birthday"
          label="День рождения"
          value={birthday}
          onPick={setBirthday}
          onClose={() => setPick(false)}
        />
      ) : null}
    </main>
  );
}

function localDay(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function RecoveryCard({
  archive,
  onDone,
}: {
  archive: NonNullable<PairProfile["archive"]>;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const until = formatRuDay(localDay(archive.purgeAt), "long");
  return (
    <section className="mt-6 min-w-0 rounded-[22px] bg-raised px-4 py-4">
      <p className="text-[16px] leading-6 break-words">
        Пара расторгнута. Данные можно восстановить в течение 30 дней{until ? ` (до ${until})` : ""}.
      </p>
      {archive.mine && !archive.partner ? (
        <p className="mt-2 text-[14px] leading-5 break-words text-muted">
          С твоей стороны уже готово. Пара вернётся, когда то же самое сделает партнёр.
        </p>
      ) : null}
      {archive.partner && !archive.mine ? (
        <p className="mt-2 text-[14px] leading-5 break-words text-muted">
          Партнёр уже хочет вернуть пару. Нажми и ты.
        </p>
      ) : null}
      {archive.blocked ? <p className="mt-2 text-[14px] leading-5 break-words text-[#e07a72]">{archive.blocked}</p> : null}
      {error ? <p className="mt-2 text-[14px] leading-5 break-words text-[#e07a72]">{error}</p> : null}
      <button
        type="button"
        disabled={busy || Boolean(archive.blocked) || archive.mine}
        onClick={() => {
          setBusy(true);
          setError("");
          void restorePair()
            .then(() => onDone())
            .catch((err: unknown) => setError(err instanceof Error ? err.message : "Не вышло восстановить"))
            .finally(() => setBusy(false));
        }}
        className="mt-4 min-h-11 w-full rounded-full bg-cream px-4 py-3 text-[16px] font-semibold break-words text-cream-fg disabled:opacity-50"
      >
        {busy ? "Восстанавливаем…" : "Восстановить пару"}
      </button>
      <p className="mt-3 text-[13px] leading-5 break-words text-muted">
        Можно связаться с кем-то другим. Старые данные доживут до срока, но вернуть их не выйдет, пока кто-то из вас уже в новой паре.
      </p>
    </section>
  );
}

function ActivitySync() {
  const joined = useCouple((s) => s.joined);
  const tab = useCouple((s) => s.tab);
  const moreOpen = useCouple((s) => s.moreOpen);
  const section = visibleSection(tab, moreOpen);

  useEffect(() => {
    if (!joined || !section || section === "chat") return;
    useCouple.getState().forgetActivitySection(section);
    void markActivitySection({ data: { section } }).catch(() => undefined);
  }, [joined, section]);

  useScreenPoll("activity", joined, ACTIVITY_POLL_MS, async () => {
    const started = activityStamp();
    const snap = await getPairActivity();
    if (activityResultIsStale(started)) return;
    const state = useCouple.getState();
    const open = visibleSection(state.tab, state.moreOpen);
    const next = open ? withoutSection(snap, open) : snap;
    if (activityResultIsStale(started)) return;
    if (open && open !== "chat" && snap.counts[open] > 0) {
      void markActivitySection({ data: { section: open } }).catch(() => undefined);
    }
    if (state.moreOpen !== "chat") state.setChatUnread(next.counts.chat);
    state.setActivity(next);
  });
  return null;
}

function ChatBadgePoll() {
  const chatOpen = useCouple((s) => s.moreOpen === "chat");
  useScreenPoll("chat-badge", !chatOpen, CHAT_BADGE_POLL_MS, async () => {
    const started = activityStamp();
    const badge = await getChatBadge();
    if (activityResultIsStale(started)) return;
    if (useCouple.getState().moreOpen === "chat") return;
    useCouple.getState().setChatUnread(badge.unread);
  });
  return null;
}

const taskUpload = new Set<string>();
const wishUpload = new Set<string>();

function AppShell() {
  const tab = useCouple((s) => s.tab);
  const tasks = useCouple((s) => s.tasks);
  const wishes = useCouple((s) => s.wishes);
  const myUserId = useCouple((s) => s.myUserId);
  const partnerUserId = useCouple((s) => s.partnerUserId);
  const localOwnerId = useCouple((s) => s.localOwnerId);
  useEffect(() => {
    if (!myUserId || localOwnerId !== myUserId) return;
    let stop = false;
    const run = async () => {
      const ready = await refreshPairTasks().catch(() => false);
      if (stop || !ready) return;
      const state = useCouple.getState();
      if (!state.myUserId || state.localOwnerId !== state.myUserId) return;
      for (const task of state.tasks) {
        if (stop) return;
        const withOwner = {
          ...task,
          ownerUserId:
            task.ownerUserId ??
            (task.owner === "both"
              ? "both"
              : task.owner === "me"
                ? state.myUserId
                : task.owner === "partner"
                  ? state.partnerUserId
                  : null),
        };
        const key = taskSyncKey(withOwner);
        if (!taskNeedsUpload(task.id, key) || taskUpload.has(task.id)) continue;
        taskUpload.add(task.id);
        try {
          const saved = await savePairTask({ data: withOwner }).catch((error: unknown) => {
            absorbUnpaired(error);
            return null;
          });
          if (!saved) continue;
          const savedKey = taskSyncKey(saved);
          markTaskSynced(task.id, savedKey);
          if (stop || savedKey === key) continue;
          useCouple.getState().replaceTaskMeta(task.id, { updatedAt: saved.updatedAt });
        } finally {
          taskUpload.delete(task.id);
        }
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [tasks, myUserId, partnerUserId, localOwnerId]);

  useEffect(() => {
    if (!myUserId || localOwnerId !== myUserId) return;
    let stop = false;
    const run = async () => {
      const ready = await refreshPairWishes().catch(() => false);
      if (stop || !ready) return;
      const state = useCouple.getState();
      if (!state.myUserId || state.localOwnerId !== state.myUserId) return;
      for (const wish of state.wishes) {
        if (stop) return;
        const withOwner = {
          ...wish,
          ownerUserId:
            wish.ownerUserId ?? (wish.owner === "me" ? state.myUserId : state.partnerUserId),
        };
        const photo = withOwner.photo.startsWith("data:")
          ? await compressPhotoData(withOwner.photo)
          : withOwner.photo;
        const packed = packWish({ ...withOwner, photo });
        const key = wishSyncKey(packed);
        if (!wishNeedsUpload(wish.id, key) || wishUpload.has(wish.id)) continue;
        wishUpload.add(wish.id);
        try {
          const saved = await savePairWish({ data: packed }).catch((error: unknown) => {
            absorbUnpaired(error);
            return null;
          });
          if (!saved) continue;
          const savedKey = wishSyncKey(saved);
          markWishSynced(wish.id, savedKey);
          if (stop || savedKey === key) continue;
          useCouple.getState().replaceWishMeta(wish.id, {
            photo: saved.photo,
            photoPath: saved.photoPath,
            updatedAt: saved.updatedAt,
          });
        } finally {
          wishUpload.delete(wish.id);
        }
      }
    };
    void run();
    return () => {
      stop = true;
    };
  }, [wishes, myUserId, partnerUserId, localOwnerId]);

  const joined = useCouple((s) => s.joined);
  const breakup = useCouple((s) => s.breakup);
  useScreenPoll("shared", joined, LIST_POLL_MS, refreshPairShared);
  useScreenPoll("capsules", joined, LIST_POLL_MS, refreshPairCapsules);

  return (
    <main
      className="app-frame safe-pad flex min-h-dvh min-w-0 flex-col overflow-x-hidden bg-bg"
      style={breakup ? { paddingTop: "var(--breakup-banner-h, 9rem)" } : undefined}
    >
      <BreakupBanner />
      <LoginNotice
        onOpenHistory={() => {
          useCouple.getState().setTab("more");
          useCouple.getState().setMore("settings");
          window.setTimeout(() => {
            document.getElementById("login-history")?.scrollIntoView({ block: "start" });
          }, 80);
        }}
      />
      {tab === "tasks" ? <TasksScreen /> : null}
      {tab === "calendar" ? <CalendarScreen /> : null}
      {tab === "wishes" ? <WishesScreen /> : null}
      {tab === "lists" ? <ListsScreen /> : null}
      {tab === "more" ? <MoreScreen /> : null}
      <ActivityFloat />
      <ActivitySync />
      <ChatBadgePoll />
      <TabBar />
    </main>
  );
}
