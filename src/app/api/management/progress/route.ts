import { getVideoProcessingProgress, subscribeVideoProgress } from "lib/video-processing";
import { hasMatchdaySession } from "lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Streams video processing progress to the authenticated client.
 * @returns A server-sent event stream.
 */
export async function GET(): Promise<Response> {
    if (!await hasMatchdaySession())
        return new Response("Authentication required", { status: 401 });

    const encoder = new TextEncoder();

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const stream = new ReadableStream({
        cancel(): void {
            cancelled = true;
            unsubscribe?.();
        },
        start(controller): void {
            const send = (progress: ReturnType<typeof getVideoProcessingProgress>): void => {
                if (cancelled)
                    return;

                try {
                    controller.enqueue(encoder.encode(`data: ${JSON.stringify(progress)}\n\n`));
                } catch {
                    cancelled = true;
                    unsubscribe?.();
                }
            };

            unsubscribe = subscribeVideoProgress(send);
            send(getVideoProcessingProgress());
        },
    });

    const headers = new Headers();

    headers.set("Cache-Control", "no-cache, no-transform");
    headers.set("Connection", "keep-alive");
    headers.set("Content-Type", "text/event-stream");
    headers.set("X-Accel-Buffering", "no");

    return new Response(stream, { headers });
}
