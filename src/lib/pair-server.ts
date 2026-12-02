import { createServerFn } from "@tanstack/react-start";
import { pairLife } from "@/lib/breakup-core";
import type { ArchiveView } from "@/lib/archive-core";
import type { BreakupView } from "@/lib/breakup-model";
import { authMiddleware } from "@/lib/auth/middleware";
import { ensureMembership, membershipOf, type ProfileRow } from "@/lib/pair-access";
import { parsePieceColor, type PieceColor } from "@/lib/pair-color";
import { assertSafeId, eqFilter, sbDelete, sbInsert, sbPatch, sbSelect } from "@/lib/supabase-app";

export type PairProfile = {
  userId: string;
  email: string | null;
  displayName: string | null;
  /** Mailbox name, used only when no display name was saved. */
  handle: string | null;
  inviteCode: string;
  birthday: string | null;
  color: PieceColor | null;
  pairId: string | null;
  seat: "a" | "b" | null;
  togetherSince: string | null;
  pairedAt: string | null;
  gettingMarried: boolean;
  weddingDate: string | null;
  breakup: BreakupView | null;
  archive: ArchiveView | null;
  notice: { id: string; actorId: string; kind: string; title: string; at: string } | null;
  partner: {
    userId: string;
    displayName: string | null;
    handle: string | null;
    inviteCode: string;
    birthday: string | null;
    color: PieceColor | null;
  } | null;
};

function savedName(row: ProfileRow) {
  const name = row.display_name?.trim();
  return name || null;
}

function handleOf(row: ProfileRow) {
  const local = row.email?.split("@")[0]?.trim();
  return local || null;
}

function dayOf(value: string | null | undefined) {
  if (!value) return null;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

export async function loadPairProfile(userId: string): Promise<PairProfile> {
  const life = await pairLife(userId);
  const me = await ensureMembership(userId);
  let partner: PairProfile["partner"] = null;
  if (me.pair) {
    const otherId = me.pair.a_user_id === userId ? me.pair.b_user_id : me.pair.a_user_id;
    if (otherId) {
      const them = (await sbSelect<ProfileRow>("app_profiles", `${eqFilter("user_id", otherId)}&select=*`))[0];
      if (them) {
        partner = {
          userId: them.user_id,
          displayName: savedName(them),
          handle: handleOf(them),
          inviteCode: them.invite_code,
          birthday: them.birthday,
          color: parsePieceColor(them.color),
        };
      }
    }
  }
  return {
    userId: me.profile.user_id,
    email: me.profile.email,
    displayName: savedName(me.profile),
    handle: handleOf(me.profile),
    inviteCode: me.profile.invite_code,
    birthday: me.profile.birthday,
    color: parsePieceColor(me.profile.color),
    pairId: me.pairId,
    seat: partner ? me.seat : null,
    togetherSince: dayOf(me.pair?.together_since),
    pairedAt: me.pair?.created_at ?? null,
    gettingMarried: Boolean(me.pair?.getting_married),
    weddingDate: dayOf(me.pair?.wedding_date),
    breakup: life.pending,
    archive: life.archive,
    notice: life.notice
      ? {
          id: life.notice.id,
          actorId: life.notice.actor_user_id,
          kind: life.notice.kind,
          title: life.notice.title,
          at: life.notice.created_at,
        }
      : null,
    partner,
  };
}

export const getMyPair = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<PairProfile> => loadPairProfile(context.userId));

export const saveMyProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { displayName?: string; birthday?: string; email?: string; color?: string }) => {
    if (input.color !== undefined && input.color !== "blue" && input.color !== "pink") {
      throw new Error("Некорректный цвет");
    }
    return input;
  })
  .handler(async ({ context, data }): Promise<PairProfile> => {
    await ensureMembership(context.userId);
    const patch: Record<string, unknown> = {};
    if (data.displayName) patch.display_name = data.displayName.slice(0, 80);
    if (data.birthday) patch.birthday = data.birthday.slice(0, 32);
    if (data.email) patch.email = data.email.slice(0, 200);
    if (data.color === "blue" || data.color === "pink") patch.color = data.color;
    if (Object.keys(patch).length) {
      await sbPatch("app_profiles", eqFilter("user_id", context.userId), patch);
    }
    return loadPairProfile(context.userId);
  });

export const saveTogetherSince = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (input === null || input === "") return null;
    if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input)) throw new Error("Некорректная дата");
    if (Number.isNaN(Date.parse(`${input}T12:00:00Z`))) throw new Error("Некорректная дата");
    return input;
  })
  .handler(async ({ context, data }): Promise<PairProfile> => {
    const me = await membershipOf(context.userId);
    if (!me?.pairId) throw new Error("Сначала соединитесь парой");
    const patched = await sbPatch(
      "app_pairs",
      eqFilter("id", assertSafeId(me.pairId)),
      { together_since: data },
    );
    if (!patched.length) throw new Error("Дату пары не удалось сохранить");
    return loadPairProfile(context.userId);
  });

export const savePairPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { gettingMarried?: boolean; weddingDate?: string | null }) => {
    const weddingDate = input.weddingDate ?? null;
    if (weddingDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(weddingDate)) throw new Error("Некорректная дата");
    return { gettingMarried: Boolean(input.gettingMarried), weddingDate };
  })
  .handler(async ({ context, data }): Promise<PairProfile> => {
    const me = await membershipOf(context.userId);
    if (!me?.pairId) throw new Error("Сначала соединитесь парой");
    const patched = await sbPatch("app_pairs", eqFilter("id", assertSafeId(me.pairId)), {
      getting_married: data.gettingMarried,
      wedding_date: data.gettingMarried ? data.weddingDate : null,
    });
    if (!patched.length) throw new Error("Дату свадьбы не удалось сохранить");
    return loadPairProfile(context.userId);
  });

export const joinByInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((code: string) => {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (clean.length < 4 || clean.length > 12) throw new Error("Короткий код");
    return clean;
  })
  .handler(async ({ context, data: code }): Promise<PairProfile> => {
    const me = await ensureMembership(context.userId);
    if (me.pairId) throw new Error("Сначала выйди из своей пары");
    const them = (await sbSelect<ProfileRow>("app_profiles", `${eqFilter("invite_code", code)}&select=*`))[0];
    if (!them) throw new Error("Код не найден");
    if (them.user_id === context.userId) throw new Error("Это твой код");

    if (them.pair_id) {
      const pairId = assertSafeId(them.pair_id);
      const pair = (await sbSelect<{ a_user_id: string; b_user_id: string | null }>("app_pairs", `${eqFilter("id", pairId)}&select=a_user_id,b_user_id`))[0];
      if (!pair || pair.a_user_id !== them.user_id || pair.b_user_id) throw new Error("В этой паре уже двое");
      const claimed = await sbPatch("app_pairs", `${eqFilter("id", pairId)}&b_user_id=is.null&${eqFilter("a_user_id", them.user_id)}`, {
        b_user_id: context.userId,
      });
      if (!claimed.length) throw new Error("В этой паре уже двое");
      const linked = await sbPatch("app_profiles", `${eqFilter("user_id", context.userId)}&pair_id=is.null`, {
        pair_id: pairId,
      });
      if (!linked.length) {
        await sbPatch("app_pairs", `${eqFilter("id", pairId)}&${eqFilter("b_user_id", context.userId)}`, {
          b_user_id: null,
        });
        throw new Error("Сначала выйди из своей пары");
      }
      return loadPairProfile(context.userId);
    }

    const pairId = crypto.randomUUID();
    try {
      await sbInsert("app_pairs", { id: pairId, a_user_id: them.user_id, b_user_id: context.userId });
    } catch {
      const again = await membershipOf(them.user_id);
      if (again?.pairId) throw new Error("В этой паре уже двое");
      throw new Error("Не вышло соединиться");
    }
    const linkedThem = await sbPatch("app_profiles", `${eqFilter("user_id", them.user_id)}&pair_id=is.null`, {
      pair_id: pairId,
    });
    if (!linkedThem.length) {
      await sbDelete("app_pairs", eqFilter("id", pairId));
      throw new Error("В этой паре уже двое");
    }
    const linkedMe = await sbPatch("app_profiles", `${eqFilter("user_id", context.userId)}&pair_id=is.null`, {
      pair_id: pairId,
    });
    if (!linkedMe.length) {
      await sbPatch("app_profiles", `${eqFilter("user_id", them.user_id)}&${eqFilter("pair_id", pairId)}`, {
        pair_id: null,
      });
      await sbDelete("app_pairs", eqFilter("id", pairId));
      throw new Error("Сначала выйди из своей пары");
    }
    return loadPairProfile(context.userId);
  });

/** Kept so an old client cannot wipe the pair. The breakup flow is the only exit. */
export const leavePairRemote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async (): Promise<PairProfile> => {
    throw new Error("Пара больше не удаляется сразу. Открой «Расторгнуть пару».");
  });
