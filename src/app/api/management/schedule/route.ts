import { getSchedulerState, saveScheduleEntry } from "lib/scheduler";
import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";

export const dynamic = "force-dynamic";

/**
 * Lists schedule entries.
 * @returns The scheduled media timeline.
 */
export async function GET(): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    return NextResponse.json(await getSchedulerState());
}

/**
 * Creates a schedule entry.
 * @param request - Entry media and local/absolute times.
 * @returns The created entry.
 */
export async function POST(request: Request): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    try {
        const input = await request.json() as { endsAt?: unknown; mediaId?: unknown; startsAt?: unknown; };

        if (typeof input.mediaId !== "string" || typeof input.startsAt !== "string" || typeof input.endsAt !== "string")
            return NextResponse.json({ error: "A media item, start time, and end time are required" }, { status: 400 });

        return NextResponse.json(await saveScheduleEntry({
            endsAt: input.endsAt,
            mediaId: input.mediaId,
            startsAt: input.startsAt,
        }), { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not save schedule";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
