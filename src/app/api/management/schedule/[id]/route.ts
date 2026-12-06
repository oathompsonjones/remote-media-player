import { deleteScheduleEntry, saveScheduleEntry } from "lib/scheduler";
import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; }>; };

/**
 * Updates an existing schedule entry.
 * @param request - Updated media and time range.
 * @param context - The entry identifier.
 * @returns The updated entry.
 */
export async function PUT(request: Request, context: Context): Promise<NextResponse> {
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
        }, (await context.params).id));
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not update schedule";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}

/**
 * Removes a schedule entry.
 * @param _request - The request.
 * @param context - The entry identifier.
 * @returns An empty success response.
 */
export async function DELETE(_request: Request, context: Context): Promise<Response> {
    if (!await hasMatchdaySession())
        return new Response(null, { status: 401 });

    await deleteScheduleEntry((await context.params).id);

    return new Response(null, { status: 204 });
}
