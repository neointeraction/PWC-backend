// One-time data fix for admin bookings that left a duplicate OPEN slot behind.
//
// Before createSessionManually (POST /sessions) claimed the counsellor's slot at the
// booked time, an admin adding a student to an uploaded slot created a session but left
// that slot OPEN and unlinked. The admin schedule then showed the time twice — an
// "NB (not booked)" slot row plus the booked session — and the slot was still offered
// to students for self-service booking.
//
// This links each active (non-cancelled) slotless session to the OPEN slot at the same
// counsellor/date/start time and marks that slot BOOKED. Sessions with no slot at that
// time are left alone (genuine admin bookings outside the uploaded inventory).
//
// Run:  pnpm db:backfill:admin-booked-slots            (apply)
//       pnpm db:backfill:admin-booked-slots --dry-run  (report only, writes nothing)
//
// Idempotent: a linked session has a slot, so re-running finds nothing left to fix.

import { prisma } from "../src/config/prisma.js";

export async function backfillAdminBookedSlots({ dryRun = false }: { dryRun?: boolean } = {}) {
  const slotless = await prisma.session.findMany({
    where: { status: { not: "CANCELLED" }, slot: null },
    select: { id: true, studentId: true, sessionNumber: true, counsellorId: true, scheduledDate: true, startTime: true },
  });

  const fixes: { sessionId: string; slotId: string; label: string }[] = [];
  for (const s of slotless) {
    const slot = await prisma.counsellorSlot.findUnique({
      where: {
        counsellorId_slotDate_startTime: { counsellorId: s.counsellorId, slotDate: s.scheduledDate, startTime: s.startTime },
      },
    });
    if (!slot || slot.status !== "OPEN" || slot.sessionId) continue;
    fixes.push({
      sessionId: s.id,
      slotId: slot.id,
      label: `${s.id}  ${s.sessionNumber}  student=${s.studentId}  ${s.scheduledDate.toISOString().slice(0, 10)} ${s.startTime}  -> slot ${slot.id}`,
    });
  }

  if (fixes.length === 0) {
    console.log("No duplicated admin-booked slots found — nothing to do.");
    return { found: 0, linked: 0, failed: 0 };
  }

  console.log(`Found ${fixes.length} session(s) sitting beside an OPEN slot at the same time:`);
  for (const f of fixes) console.log(`  ${f.label}`);

  if (dryRun) {
    console.log("\n--dry-run: no writes made.");
    return { found: fixes.length, linked: 0, failed: 0 };
  }

  let linked = 0;
  let failed = 0;
  for (const f of fixes) {
    try {
      // Guarded on status so a slot booked by someone else since the scan isn't stolen.
      const res = await prisma.counsellorSlot.updateMany({
        where: { id: f.slotId, status: "OPEN", sessionId: null },
        data: { status: "BOOKED", sessionId: f.sessionId },
      });
      if (res.count === 1) linked++;
      else {
        failed++;
        console.error(`  slot ${f.slotId} changed since the scan — skipped session ${f.sessionId}`);
      }
    } catch (err) {
      failed++;
      console.error(`  failed to link session ${f.sessionId} to slot ${f.slotId}:`, err);
    }
  }

  console.log(`\nlinked ${linked}, failed ${failed}, out of ${fixes.length} found.`);
  return { found: fixes.length, linked, failed };
}

const invokedDirectly = process.argv[1]?.includes("backfill-admin-booked-slots");
if (invokedDirectly) {
  backfillAdminBookedSlots({ dryRun: process.argv.includes("--dry-run") })
    .then(() => prisma.$disconnect())
    .catch(async (err) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
