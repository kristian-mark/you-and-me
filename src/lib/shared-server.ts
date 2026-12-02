import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { touchPair } from "@/lib/breakup-core";
import { membershipOf } from "@/lib/pair-access";
import { castVote, listShared, saveSharedRow, saveVote } from "@/lib/shared-core";
import { NotPairedError } from "@/lib/not-paired";

function lift(error: unknown): never {
  if (error instanceof Error && error.message && !/^supabase \d+$/.test(error.message)) throw error;
  throw new Error("Не вышло сохранить");
}

async function ready(userId: string) {
  const touched = await touchPair(userId);
  if (!touched.pairId) throw new NotPairedError();
  const me = await membershipOf(userId);
  const partnerId = me?.pair
    ? me.pair.a_user_id === userId
      ? me.pair.b_user_id
      : me.pair.a_user_id
    : null;
  return { pairId: touched.pairId, partnerId };
}

export const listPairShared = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      const { pairId, partnerId } = await ready(context.userId);
      const data = await listShared(context.userId, pairId, partnerId);
      return {
        rows: data.rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          authorUserId: row.authorUserId,
          updatedAt: row.updatedAt,
          deleted: Boolean(row.deleted),
          payload: JSON.stringify(row.payload),
        })),
        votes: data.votes.map((vote) => ({
          id: vote.id,
          authorUserId: vote.authorUserId,
          question: vote.question,
          options: vote.options,
          myChoice: vote.myChoice,
          partnerChoice: vote.partnerChoice,
          partnerVoted: vote.partnerVoted,
          createdAt: vote.createdAt,
          updatedAt: vote.updatedAt,
          deleted: Boolean(vote.deleted),
        })),
      };
    } catch (error) {
      lift(error);
    }
  });

export const savePairShared = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { kind?: string; id?: string; payload?: unknown; deleted?: boolean }) => input)
  .handler(async ({ context, data }) => {
    try {
      await ready(context.userId);
      return await saveSharedRow(context.userId, data);
    } catch (error) {
      lift(error);
    }
  });

export const savePairVote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id?: string; question?: string; options?: { id?: string; text?: string }[]; deleted?: boolean }) => input)
  .handler(async ({ context, data }) => {
    try {
      await ready(context.userId);
      await saveVote(context.userId, data);
    } catch (error) {
      lift(error);
    }
  });

export const castPairVote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id?: string; optionId?: string }) => input)
  .handler(async ({ context, data }) => {
    try {
      await ready(context.userId);
      await castVote(context.userId, data);
    } catch (error) {
      lift(error);
    }
  });
