import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";
import { nodeReadableToWebStream } from "lib/web-stream";
import { openMediaThumbnail } from "lib/scheduler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string; }>; };

/**
 * Streams the generated preview image for a video.
 * @param _request - The incoming request.
 * @param context - The media ID.
 * @returns The generated JPEG thumbnail.
 */
export async function GET(_request: Request, context: Context): Promise<Response> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    const thumbnail = await openMediaThumbnail((await context.params).id);

    if (!thumbnail)
        return new Response(null, { status: 404 });

    const headers = new Headers();

    headers.set("cache-control", "private, max-age=3600");
    headers.set("content-type", "image/jpeg");

    return new NextResponse(nodeReadableToWebStream(thumbnail), { headers });
}
