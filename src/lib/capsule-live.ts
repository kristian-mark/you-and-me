import { localMidnightIso, type CapsuleDto } from "@/lib/capsule-model";
import { listPairCapsules, savePairCapsule, seedPairCapsules } from "@/lib/capsule-server";
import { useCouple, type Capsule } from "@/lib/couple-store";
import { absorbUnpaired } from "@/lib/pair-end";
import { planRemoteSync } from "@/lib/pair-sync";

function toLocal(dto: CapsuleDto, myId: string): Capsule {
  const mine = dto.authorUserId === myId;
  return {
    id: dto.id,
    title: dto.title,
    body: dto.body,
    to: mine ? "partner" : "me",
    opensAt: dto.opensAt,
    createdAt: dto.createdAt,
    author: mine ? "me" : "partner",
    updatedAt: dto.updatedAt,
    sealed: dto.sealed,
    deleted: dto.deleted,
  };
}

function deletedCapsuleIds(ids: string[]) {
  return ids.filter((key) => key.startsWith("capsule:")).map((key) => key.slice("capsule:".length));
}

export async function refreshPairCapsules() {
  const state = useCouple.getState();
  if (!state.joined || !state.myUserId || state.localOwnerId !== state.myUserId || !state.pairCode) return false;
  const myId = state.myUserId;
  const pairId = state.pairCode;
  try {
    if (state.capsuleSeededPairId !== pairId) {
      const mine = state.capsules.filter((capsule) => capsule.author === "me" && capsule.body.trim());
      const seeded = await seedPairCapsules({
        data: {
          capsules: mine.map((capsule) => ({
            id: capsule.id,
            title: capsule.title,
            body: capsule.body,
            opensOn: capsule.opensAt.slice(0, 10),
            opensAt: localMidnightIso(capsule.opensAt.slice(0, 10)) || capsule.opensAt,
          })),
        },
      });
      if (useCouple.getState().pairCode !== pairId) return false;
      useCouple.setState({
        capsules: seeded.filter((row) => !row.deleted).map((row) => toLocal(row, myId)),
        capsuleSeededPairId: pairId,
      });
      return true;
    }
    const remote = (await listPairCapsules()).map((row) => toLocal(row, myId));
    if (useCouple.getState().pairCode !== pairId) return false;
    const current = useCouple.getState();
    const plan = planRemoteSync(
      current.capsules.filter((capsule) => !capsule.deleted),
      remote.filter((capsule) => !capsule.deleted),
      deletedCapsuleIds(current.deletedSharedIds),
    );
    for (const capsule of plan.next) {
      if (capsule.author !== "me" || !capsule.body) continue;
      const onServer = remote.find((row) => row.id === capsule.id);
      if (onServer) continue;
      const saved = await savePairCapsule({
        data: {
          id: capsule.id,
          title: capsule.title,
          body: capsule.body,
          opensOn: capsule.opensAt.slice(0, 10),
          opensAt: localMidnightIso(capsule.opensAt.slice(0, 10)) || capsule.opensAt,
        },
      });
      if (saved) {
        const local = toLocal(saved, myId);
        const idx = plan.next.findIndex((row) => row.id === capsule.id);
        if (idx >= 0) plan.next[idx] = local;
      }
    }
    for (const id of deletedCapsuleIds(current.deletedSharedIds)) {
      await savePairCapsule({ data: { id, deleted: true } }).catch(() => undefined);
    }
    const forget = deletedCapsuleIds(current.deletedSharedIds).map((id) => `capsule:${id}`);
    useCouple.setState({
      capsules: plan.next,
      deletedSharedIds: useCouple.getState().deletedSharedIds.filter((key) => !forget.includes(key)),
    });
    return true;
  } catch (error) {
    absorbUnpaired(error);
    return false;
  }
}
