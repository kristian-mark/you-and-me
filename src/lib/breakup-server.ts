import { createServerFn } from "@tanstack/react-start";
import { pressRestore } from "@/lib/archive-core";
import { authMiddleware } from "@/lib/auth/middleware";
import { cancelBreakup, confirmBreakup, refuseBreakup, requestBreakup } from "@/lib/breakup-core";
import { loadPairProfile } from "@/lib/pair-server";

function lift(error: unknown): never {
  if (error instanceof Error && error.message && !/^supabase \d+$/.test(error.message)) throw error;
  throw new Error("Не вышло обновить пару");
}

export const requestPairBreakup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      await requestBreakup(context.userId);
      return await loadPairProfile(context.userId);
    } catch (error) {
      lift(error);
    }
  });

export const confirmPairBreakup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      await confirmBreakup(context.userId);
      return await loadPairProfile(context.userId);
    } catch (error) {
      lift(error);
    }
  });

export const refusePairBreakup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      await refuseBreakup(context.userId);
      return await loadPairProfile(context.userId);
    } catch (error) {
      lift(error);
    }
  });

export const cancelPairBreakup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      await cancelBreakup(context.userId);
      return await loadPairProfile(context.userId);
    } catch (error) {
      lift(error);
    }
  });

export const restorePair = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    try {
      await pressRestore(context.userId);
      return await loadPairProfile(context.userId);
    } catch (error) {
      lift(error);
    }
  });
