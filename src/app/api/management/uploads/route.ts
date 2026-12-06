import { createUploadSession, getUploadSession, maximumChunkSize, removeUploadSession } from "lib/resumable-upload";
import { NextResponse } from "next/server";
import { findDuplicateMedia } from "lib/scheduler";
import { hasMatchdaySession } from "lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts a new upload session for a matchday video.
 * @param request - The incoming HTTP request containing the upload details.
 * @returns A JSON response containing the upload session details or an error message.
 */
export async function POST(request: Request): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    try {
        const body = await request.json() as {
            filename?: unknown;
            sessionId?: unknown;
            size?: unknown;
            sourceSha256?: unknown;
        };

        if (typeof body.filename !== "string" || typeof body.size !== "number" ||
            typeof body.sourceSha256 !== "string" || !(/^[a-f0-9]{64}$/u).test(body.sourceSha256)) {
            return NextResponse.json(
                { error: "A filename, file size, and valid file hash are required" },
                { status: 400 },
            );
        }

        const duplicate = await findDuplicateMedia("video", body.sourceSha256);

        if (duplicate !== null) {
            if (typeof body.sessionId === "string") {
                const existing = await getUploadSession(body.sessionId).catch(() => null);

                if (existing?.sourceSha256 === body.sourceSha256)
                    await removeUploadSession(body.sessionId);
            }

            return NextResponse.json({ duplicate });
        }

        if (typeof body.sessionId === "string") {
            const existing = await getUploadSession(body.sessionId).catch(() => null);

            if (existing?.size === body.size && existing.sourceSha256 === body.sourceSha256)
                return NextResponse.json({ ...existing, chunkSize: maximumChunkSize });
        }

        const session = await createUploadSession(body.filename, body.size, body.sourceSha256);

        return NextResponse.json({ ...session, chunkSize: maximumChunkSize }, { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not start upload";

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
