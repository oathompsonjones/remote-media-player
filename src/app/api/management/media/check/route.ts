import { type DisplayMediaType, findDuplicateMedia } from "lib/scheduler";
import { NextResponse } from "next/server";
import { hasMatchdaySession } from "lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mediaTypes = new Set<DisplayMediaType>(["html", "image", "video"]);

/**
 * Checks whether the supplied source-file hash is already in the media library.
 * @param request - The duplicate-check request.
 * @returns The existing media item, or null when the content is new.
 */
export async function POST(request: Request): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    try {
        const body = await request.json() as { sha256?: unknown; type?: unknown; };

        if (typeof body.sha256 !== "string" || !(/^[a-f0-9]{64}$/u).test(body.sha256) ||
            typeof body.type !== "string" || !mediaTypes.has(body.type as DisplayMediaType))
            return NextResponse.json({ error: "A valid media type and SHA-256 hash are required" }, { status: 400 });

        const duplicate = await findDuplicateMedia(body.type as DisplayMediaType, body.sha256);

        return NextResponse.json({ duplicate });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not check the media library";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
