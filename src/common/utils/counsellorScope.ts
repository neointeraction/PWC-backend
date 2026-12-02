import { prisma } from "../../config/prisma.js";
import type { AccessTokenPayload } from "../middlewares/auth.js";

// Resolves the Counsellor row behind a COUNSELLOR login, for scoping staff reads to that
// counsellor's own students/projects.
//   undefined → not a counsellor (admin/other staff): no scoping
//   null      → a COUNSELLOR login with no Counsellor row: scope to nothing
//   string    → the counsellor's id
export async function resolveCounsellorScope(
  requestingUser?: AccessTokenPayload
): Promise<string | null | undefined> {
  if (requestingUser?.role !== "COUNSELLOR") return undefined;
  const counsellor = await prisma.counsellor.findUnique({
    where: { userId: requestingUser.sub },
    select: { id: true },
  });
  return counsellor?.id ?? null;
}
