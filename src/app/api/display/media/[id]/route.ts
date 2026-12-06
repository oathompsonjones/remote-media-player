import { type MediaByteRange, openMedia } from "lib/scheduler";
import { NextResponse } from "next/server";
import { nodeReadableToWebStream } from "lib/web-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; }>; };

/**
 * Parses one requested byte range.
 * @param value - The Range header value.
 * @param size - The media file size.
 * @returns The selected range, or null if the range is invalid.
 */
function parseByteRange(value: string, size: number): MediaByteRange | null {
    const match = (/^bytes=(\d*)-(\d*)$/u).exec(value);

    if (!match || size < 1)
        return null;

    const suffixLength = match[1] === "" ? Number(match[2]) : null;
    const start = suffixLength === null ? Number(match[1]) : Math.max(0, size - suffixLength);
    const requestedEnd = suffixLength !== null || match[2] === "" ? size - 1 : Number(match[2]);

    if (
        !Number.isInteger(start) || !Number.isInteger(requestedEnd) || start < 0 ||
        start >= size || requestedEnd < start
    )
        return null;

    return { end: Math.min(requestedEnd, size - 1), start };
}

/**
 * Streams a media-library item to an authenticated-by-device display client.
 * @param request - The HTTP request, including an optional Range header.
 * @param context - The media ID.
 * @returns The stored media file.
 */
export async function GET(request: Request, context: Context): Promise<Response> {
    const { id } = await context.params;
    const opened = await openMedia(id);

    if (!opened)
        return new Response("Media not found", { status: 404 });

    const rangeHeader = request.headers.get("range");
    let selectedRange: MediaByteRange | null = null;

    if (rangeHeader !== null && opened.media.type === "video") {
        selectedRange = parseByteRange(rangeHeader, opened.size);

        if (selectedRange === null) {
            opened.stream.destroy();
            const rangeHeaders = new Headers();

            rangeHeaders.set("content-range", `bytes */${opened.size}`);

            return new Response(null, { headers: rangeHeaders, status: 416 });
        }

        opened.stream.destroy();
    }

    const responseMedia = selectedRange === null ? opened : await openMedia(id, selectedRange);

    if (!responseMedia)
        return new Response("Media not found", { status: 404 });

    const headers = new Headers();

    headers.set("cache-control", "no-store");
    headers.set("content-length", String(selectedRange === null
        ? responseMedia.size
        : selectedRange.end - selectedRange.start + 1));
    headers.set("content-type", responseMedia.media.mimeType);

    if (responseMedia.media.type === "video")
        headers.set("accept-ranges", "bytes");

    if (selectedRange !== null)
        headers.set("content-range", `bytes ${selectedRange.start}-${selectedRange.end}/${responseMedia.size}`);

    return new NextResponse(nodeReadableToWebStream(responseMedia.stream), {
        headers,
        status: selectedRange === null ? 200 : 206,
    });
}
