import { getSchedulerState, uploadStaticMedia } from "lib/scheduler";
import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lists uploaded display media.
 * @returns The media library.
 */
export async function GET(): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    return NextResponse.json(await getSchedulerState());
}

/**
 * Uploads an image or standalone HTML file.
 * @param request - The raw media upload request.
 * @returns The registered media item.
 */
export async function POST(request: Request): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    const encodedFilename = request.headers.get("x-filename");
    let filename: string | null = null;

    try {
        filename = encodedFilename === null ? null : decodeURIComponent(encodedFilename);
    } catch {
        return NextResponse.json({ error: "The filename is invalid" }, { status: 400 });
    }

    const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.toLowerCase();
    const contentLength = Number(request.headers.get("content-length"));

    if (filename === null || filename.length === 0 || request.body === null)
        return NextResponse.json({ error: "A filename and file body are required" }, { status: 400 });

    try {
        const length = Number.isFinite(contentLength) ? contentLength : undefined;

        if (contentType === "video/mp4")
            return NextResponse.json({ error: "Videos must use the resumable upload endpoint" }, { status: 400 });

        const media = await uploadStaticMedia(request.body, filename, length);

        return NextResponse.json(media, { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not upload media";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
