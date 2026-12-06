import type { Readable } from "node:stream";

/**
 * Adapts a Node readable stream while respecting Web Stream backpressure and cancellation.
 * @param source - The Node stream to expose to a Response.
 * @returns A Web ReadableStream that destroys the source when its consumer disconnects.
 */
export function nodeReadableToWebStream(source: Readable): ReadableStream<Uint8Array> {
    const iterator = source[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
    let cancelled = false;

    return new ReadableStream({
        cancel(): void {
            cancelled = true;
            source.destroy();
        },
        async pull(controller): Promise<void> {
            try {
                const next = await iterator.next();

                if (cancelled)
                    return;

                if (next.done === true)
                    controller.close();
                else
                    controller.enqueue(next.value);
            } catch (error) {
                if (!cancelled)
                    controller.error(error);
            }
        },
    });
}
