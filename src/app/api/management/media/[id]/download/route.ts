import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";
import { nodeReadableToWebStream } from "lib/web-stream";
import { openMedia } from "lib/scheduler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string; }>; };

/**
 * Downloads a media library file.
 * @param _request - The incoming request.
 * @param context - The media ID.
 * @returns The stored media file as an attachment.
 */
export async function GET(_request: Request, context: Context): Promise<Response> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    const opened = await openMedia((await context.params).id);

    if (!opened)
        return new Response("Media not found", { status: 404 });

    const headers = new Headers();

    headers.set("cache-control", "private, no-store");
    headers.set("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(opened.media.filename)}`);
    headers.set("content-length", String(opened.media.size));
    headers.set("content-type", "application/octet-stream");

    return new NextResponse(nodeReadableToWebStream(opened.stream), { headers });
}
