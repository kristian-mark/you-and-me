import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { touchPair } from "@/lib/breakup-core";
import { listCapsules, saveCapsule, seedCapsules } from "@/lib/capsule-core";
import type { CapsuleDto } from "@/lib/capsule-model";
import { NotPairedError } from "@/lib/not-paired";

function lift(error: unknown): never {
  if (error instanceof Error && error.message && !/^supabase \d+$/.test(error.message)) throw error;
  throw new Error("Капсула не сохранилась");
}

async function pairIdOf(userId: string) {
  const touched = await touchPair(userId);
  if (!touched.pairId) throw new NotPairedError();
  return touched.pairId;
}

export const listPairCapsules = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<CapsuleDto[]> => {
    try {
      const pairId = await pairIdOf(context.userId);
      return await listCapsules(context.userId, pairId);
    } catch (error) {
      lift(error);
    }
  });

export const savePairCapsule = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id?: string; title?: string; body?: string; opensOn?: string; opensAt?: string; deleted?: boolean }) => input)
  .handler(async ({ context, data }) => {
    try {
      await pairIdOf(context.userId);
      return await saveCapsule(context.userId, data);
    } catch (error) {
      lift(error);
    }
  });

export const seedPairCapsules = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { capsules?: { id?: string; title?: string; body?: string; opensOn?: string; opensAt?: string }[] }) => ({
    capsules: input.capsules ?? [],
  }))
  .handler(async ({ context, data }) => {
    try {
      await pairIdOf(context.userId);
      return await seedCapsules(context.userId, data.capsules);
    } catch (error) {
      lift(error);
    }
  });
