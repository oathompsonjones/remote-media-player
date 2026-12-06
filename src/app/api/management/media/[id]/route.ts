import { NextResponse } from "next/server";
import { deleteMedia } from "lib/scheduler";
import { hasMatchdaySession } from "lib/auth";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; }>; };

/**
 * Deletes unused media.
 * @param _request - The request.
 * @param context - The media identifier.
 * @returns An empty success response.
 */
export async function DELETE(_request: Request, context: Context): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    try {
        await deleteMedia((await context.params).id);

        return new NextResponse(null, { status: 204 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not delete media";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
