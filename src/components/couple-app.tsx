import { useEffect, useRef, useState } from "react";
import { ActivityFloat } from "@/components/activity-bell";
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
  saveTogetherSince,
  type PairProfile,
} from "@/lib/pair-server";
import { savePairTask } from "@/lib/pair-tasks";
import { packWish, savePairWish } from "@/lib/pair-wishes";
import { refreshCoupleQuiz } from "@/lib/quiz-live";
import { activityResultIsStale, activityStamp } from "@/lib/activity-gate";
import { ACTIVITY_POLL_MS, visibleSection, withoutSection } from "@/lib/activity-model";
import { getPairActivity, markActivitySection } from "@/lib/activity-server";
import { CHAT_BADGE_POLL_MS } from "@/lib/chat-model";
import { getChatBadge } from "@/lib/chat-server";
import {
  PAIR_POLL_MS,
  PAIR_WAIT_POLL_MS,
  refreshScreen,
  setPollErrorGuard,
  useScreenPoll,
} from "@/lib/screen-poll";

setPollErrorGuard(absorbUnpaired);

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
  const serverUnpaired = useRef(false);
  const pairEpoch = useRef(0);
  const pushedAnniversary = useRef("");
  const pushedEmail = useRef("");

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
      if (reason === "partner") setNotice(PARTNER_LEFT_MESSAGE);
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
          setNotice("");
          partnerArrived();
          void refreshCoupleQuiz().catch((quizError: unknown) => {
            absorbUnpaired(quizError);
          });
        } else if (stalePair) {
          endLocalPair("partner");
          setNotice(PARTNER_LEFT_MESSAGE);
        }
      } catch (err) {
        const raw = err instanceof Error ? err.message : "Облако не ответило";
        if (/unauthor/i.test(raw)) {
          setNeedsLogin(true);
          if (authEnabled) void signOut("/login").catch(() => undefined);
          return;
        }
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
    <main className="app-frame safe-pad flex min-h-dvh flex-col px-5 pt-12 pb-10">
      <LoginNotice className="pt-3" />
      <div>
        <h1 className="text-[34px] font-semibold tracking-tight">Мы</h1>
      </div>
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

  return (
    <main className="app-frame safe-pad flex min-h-dvh min-w-0 flex-col bg-bg">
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
