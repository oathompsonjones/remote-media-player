import { findDuplicateMedia, uploadVideoMedia } from "lib/scheduler";
import { getCompletedUpload, removeUploadSession } from "lib/resumable-upload";
import { NextResponse } from "next/server";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { hasMatchdaySession } from "lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { readonly params: Promise<{ readonly id: string; }>; };

/**
 * Hashes a completed source video before it reaches the transcoder.
 * @param filePath - The completed resumable upload path.
 * @returns The lowercase SHA-256 hash.
 */
async function hashSourceFile(filePath: string): Promise<string> {
    const hash = createHash("sha256");

    for await (const chunk of createReadStream(filePath) as AsyncIterable<Uint8Array>)
        hash.update(chunk);

    return hash.digest("hex");
}

/**
 * Completes the upload process for a given video file.
 * @param _request - The incoming HTTP request.
 * @param context - The request context containing route parameters.
 * @returns A JSON response indicating the result of the upload completion.
 */
export async function POST(_request: Request, context: Context): Promise<NextResponse> {
    if (!await hasMatchdaySession())
        return NextResponse.json({ error: "Authentication required" }, { status: 401 });

    let id = "";

    try {
        ({ id } = await context.params);
        const { session, filePath } = await getCompletedUpload(id);
        const sourceSha256 = await hashSourceFile(filePath);

        if (session.sourceSha256 !== undefined && session.sourceSha256 !== sourceSha256) {
            await removeUploadSession(id);
            throw new Error("The uploaded file hash did not match the browser-checked file");
        }

        const duplicate = await findDuplicateMedia("video", sourceSha256);

        if (duplicate !== null) {
            await removeUploadSession(id);

            return NextResponse.json({ duplicate: true, media: duplicate });
        }

        const body = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
        const metadata = await uploadVideoMedia(body, session.filename, session.size, sourceSha256);

        await removeUploadSession(id);

        return NextResponse.json(metadata);
    } catch (error) {
        const message = error instanceof Error ? error.message : "Could not complete upload";

        if (id && (message.includes("expired") || message.includes("not found")))
            await removeUploadSession(id).catch(() => undefined);

        return NextResponse.json({ error: message }, { status: 400 });
    }
}
