import type { MediaItem } from "./types";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";

export type UploadCallbacks = {
    onHashing: (hashing: boolean) => void;
    onPhase: (phase: string) => void;
    onProgress: (progress: number) => void;
    onUploading: (uploading: boolean) => void;
};

/**
 * Hashes a file incrementally without holding the whole file in memory.
 * @param file - The selected media file.
 * @param onProgress - Reports the hash progress percentage.
 * @returns The lowercase SHA-256 digest.
 */
async function hashFile(file: File, onProgress: (progress: number) => void): Promise<string> {
    const hash = sha256.create();
    const chunkSize = 4 * 1024 * 1024;

    for (let offset = 0; offset < file.size; offset += chunkSize) {
        // Chunks must be hashed in file order, while keeping memory usage bounded.
        // eslint-disable-next-line no-await-in-loop
        const chunk = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());

        hash.update(chunk);
        onProgress(Math.min(100, Math.round((offset + chunk.byteLength) / file.size * 100)));
    }

    return bytesToHex(hash.digest());
}

/**
 * Reads a server error response with a status-based fallback.
 * @param response - The failed response.
 * @returns The message suitable for display.
 */
async function readError(response: Response): Promise<string> {
    try {
        return ((await response.json()) as { error?: string; }).error ?? `Request failed (${response.status})`;
    } catch {
        return `Request failed (${response.status})`;
    }
}

/**
 * Queries the server for the confirmed upload offset.
 * @param sessionId - The resumable upload ID.
 * @returns The current offset, or null when the session is no longer available.
 */
async function confirmedOffset(sessionId: string): Promise<number | null> {
    const response = await fetch(`/api/management/uploads/${sessionId}`, { method: "HEAD" });

    if (!response.ok)
        return null;

    return Number(response.headers.get("upload-offset"));
}

/**
 * Sends a single chunk and recovers when the server already stored it.
 * @param sessionId - The resumable upload ID.
 * @param chunk - The bytes to send.
 * @param offset - The expected byte offset.
 * @returns The server-confirmed next offset.
 */
async function sendChunk(sessionId: string, chunk: Blob, offset: number): Promise<number> {
    const headers = new Headers();

    headers.set("content-type", "application/offset+octet-stream");
    headers.set("upload-offset", String(offset));
    const response = await fetch(`/api/management/uploads/${sessionId}`, {
        body: chunk,
        headers,
        method: "PATCH",
    });

    if (response.ok)
        return Number(response.headers.get("upload-offset"));

    if (response.status === 409) {
        const serverOffset = await confirmedOffset(sessionId);

        if (serverOffset !== null && serverOffset !== offset)
            return serverOffset;
    }

    throw new Error(await readError(response));
}

/**
 * Retries one chunk after transient network failures.
 * @param sessionId - The resumable upload ID.
 * @param chunk - The bytes to send.
 * @param offset - The expected byte offset.
 * @param attempt - The number of network retries already attempted.
 * @returns The server-confirmed next offset.
 */
async function sendChunkWithRetry(sessionId: string, chunk: Blob, offset: number, attempt = 0): Promise<number> {
    try {
        return await sendChunk(sessionId, chunk, offset);
    } catch (error) {
        if (!(error instanceof TypeError))
            throw error;

        await new Promise<void>((resolve) => {
            setTimeout(resolve, Math.min(1000 * 2 ** attempt, 10000));
        });
        const serverOffset = await confirmedOffset(sessionId);

        if (serverOffset !== null && serverOffset > offset)
            return serverOffset;

        if (serverOffset === null)
            throw new Error("Upload session expired. Reselect the file to start again.");

        return sendChunkWithRetry(sessionId, chunk, offset, attempt + 1);
    }
}

/**
 * Uploads all remaining chunks in the server-required order.
 * @param file - The source video file.
 * @param sessionId - The resumable upload ID.
 * @param initialOffset - The server-confirmed initial offset.
 * @param chunkSize - The configured maximum chunk size.
 * @param onProgress - Reports the upload progress percentage.
 */
async function sendRemainingChunks(
    file: File,
    sessionId: string,
    initialOffset: number,
    chunkSize: number,
    onProgress: (progress: number) => void,
): Promise<void> {
    let nextOffset = initialOffset;

    while (nextOffset < file.size) {
        const chunk = file.slice(nextOffset, Math.min(nextOffset + chunkSize, file.size));

        // The server accepts only the next expected offset, so chunks cannot be sent concurrently.
        // eslint-disable-next-line no-await-in-loop
        nextOffset = await sendChunkWithRetry(sessionId, chunk, nextOffset);
        onProgress(Math.min(99, Math.round(nextOffset / file.size * 100)));
    }
}

/**
 * Starts or resumes a video upload, then asks the server to optimise it.
 * @param file - The selected MP4 file.
 * @param sourceSha256 - The browser-computed original-file digest.
 * @param callbacks - Upload progress callbacks.
 * @returns The existing duplicate, if the server detected one.
 */
async function uploadVideo(
    file: File,
    sourceSha256: string,
    callbacks: UploadCallbacks,
): Promise<boolean> {
    const storageKey = `matchday-upload:${file.name}:${file.size}:${file.lastModified}:${sourceSha256}`;
    const headers = new Headers();

    headers.set("content-type", "application/json");
    const start = await fetch("/api/management/uploads", {
        body: JSON.stringify({
            filename: file.name,
            sessionId: localStorage.getItem(storageKey),
            size: file.size,
            sourceSha256,
        }),
        headers,
        method: "POST",
    });

    if (!start.ok)
        throw new Error(await readError(start));

    const result = await start.json() as {
        chunkSize?: number;
        duplicate?: MediaItem;
        error?: string;
        id?: string;
        offset?: number;
    };

    if (result.duplicate !== undefined) {
        localStorage.removeItem(storageKey);

        return true;
    }

    if (result.id === undefined || result.offset === undefined || result.chunkSize === undefined)
        throw new Error(result.error ?? "Could not start video upload");

    const sessionId = result.id;

    localStorage.setItem(storageKey, sessionId);
    callbacks.onUploading(true);
    callbacks.onPhase("Uploading video");
    callbacks.onProgress(Math.min(99, Math.round(result.offset / file.size * 100)));
    await sendRemainingChunks(file, sessionId, result.offset, result.chunkSize, callbacks.onProgress);
    callbacks.onPhase("Optimising video for display");
    callbacks.onProgress(0);

    const complete = await fetch(`/api/management/uploads/${sessionId}/complete`, { method: "POST" });

    if (!complete.ok)
        throw new Error(await readError(complete));

    const completeResult = await complete.json() as { duplicate?: boolean; };

    localStorage.removeItem(storageKey);

    return completeResult.duplicate === true;
}

/**
 * Checks for a duplicate and uploads one static media file.
 * @param file - The selected image or HTML file.
 * @param sourceSha256 - The browser-computed original-file digest.
 * @returns Whether the server reported a duplicate.
 */
async function uploadStaticMedia(file: File, sourceSha256: string): Promise<boolean> {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const type = extension === "html" ? "html" : "image";
    const checkHeaders = new Headers();

    checkHeaders.set("content-type", "application/json");
    const check = await fetch("/api/management/media/check", {
        body: JSON.stringify({ sha256: sourceSha256, type }),
        headers: checkHeaders,
        method: "POST",
    });
    const checkResult = await check.json() as { duplicate?: MediaItem | null; error?: string; };

    if (!check.ok)
        throw new Error(checkResult.error ?? "Could not check the media library");

    if (checkResult.duplicate !== null && checkResult.duplicate !== undefined)
        return true;

    const uploadHeaders = new Headers();

    uploadHeaders.set("content-type", file.type || "application/octet-stream");
    uploadHeaders.set("x-filename", encodeURIComponent(file.name));
    const response = await fetch("/api/management/media", {
        body: file,
        headers: uploadHeaders,
        method: "POST",
    });
    const result = await response.json() as { duplicate?: boolean; error?: string; };

    if (!response.ok)
        throw new Error(result.error ?? "Upload failed");

    return result.duplicate === true;
}

/**
 * Hashes and uploads an image, HTML page, or MP4, reporting progress to the UI.
 * @param file - The selected media file.
 * @param callbacks - Upload progress callbacks.
 * @returns Whether the media already existed.
 */
export async function uploadMediaFile(file: File, callbacks: UploadCallbacks): Promise<boolean> {
    callbacks.onPhase("Checking file for duplicates");
    callbacks.onHashing(true);
    const sourceSha256 = await hashFile(file, callbacks.onProgress);

    callbacks.onHashing(false);

    if ((/\.mp4$/iu).test(file.name))
        return uploadVideo(file, sourceSha256, callbacks);

    return uploadStaticMedia(file, sourceSha256);
}
