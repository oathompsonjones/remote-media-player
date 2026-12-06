import type { IncomingMessage, ServerResponse } from "node:http";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { pipeline } from "node:stream/promises";

type RemoteMedia = Readonly<{
    downloadUrl: string;
    filename: string;
    id: string;
    mimeType: string;
    sha256: string;
    size: number;
    type: "html" | "image" | "video";
}>;
const root = process.env.RUGBY_DISPLAY_DIR ?? "/opt/rugby-display";
const serverUrl = (process.env.RUGBY_DISPLAY_URL ?? "https://example.com").replace(/\/$/u, "");
const port = Number(process.env.RUGBY_DISPLAY_PORT ?? 8787);
const mediaDirectory = path.join(root, "media");
const metadataPath = path.join(root, "metadata.json");
const displayDirectory = path.dirname(fileURLToPath(import.meta.url));

/**
 * Reads metadata for the locally cached video.
 * @returns The cached metadata, or null when it is unavailable.
 */
async function localMetadata(): Promise<RemoteMedia | null> {
    try {
        const saved = JSON.parse(await readFile(metadataPath, "utf8")) as Partial<RemoteMedia>;

        if (saved.type !== undefined && saved.mimeType !== undefined)
            return saved as RemoteMedia;

        // Keep the previously cached video playable after upgrading the Pi client while offline.
        const legacy: RemoteMedia = {
            downloadUrl: "/current.mp4",
            filename: saved.filename ?? "current.mp4",
            id: saved.id ?? "legacy-current-video",
            mimeType: "video/mp4",
            sha256: saved.sha256 ?? "",
            size: saved.size ?? 0,
            type: "video",
        };

        await mkdir(mediaDirectory, { recursive: true });
        const legacyPath = path.join(root, "current.mp4");

        if (await stat(legacyPath).catch(() => null))
            await copyFile(legacyPath, cachedPath(legacy));

        await writeFile(metadataPath, `${JSON.stringify(legacy)}\n`, "utf8");

        return legacy;
    } catch {
        return null;
    }
}
/**
 * Calculates a file's SHA-256 digest.
 * @param filePath - The file to hash.
 * @returns The hexadecimal digest.
 */
async function hashFile(filePath: string): Promise<string> {
    const hash = createHash("sha256");

    for await (const chunk of createReadStream(filePath) as AsyncIterable<Uint8Array>)
        hash.update(chunk);

    return hash.digest("hex");
}

/**
 * Writes a message to standard output.
 * @param message - The message to write.
 */
function logInfo(message: string): void {
    process.stdout.write(`${message}\n`);
}

/**
 * Writes a message to standard error.
 * @param message - The message to write.
 */
function logError(message: string): void {
    process.stderr.write(`${message}\n`);
}

/**
 * Builds the local cache path for a media item.
 * @param media - The remote item whose local path is needed.
 * @returns The media item's path in the Pi cache.
 */
function cachedPath(media: RemoteMedia): string {
    let extension = ".html";

    if (media.type === "video")
        extension = ".mp4";
    else if (media.mimeType === "image/png")
        extension = ".png";
    else if (media.type === "image")
        extension = ".jpg";

    return path.join(mediaDirectory, `${media.id}${extension}`);
}

/**
 * Downloads, verifies, and caches the media selected by the server.
 * @param remote - Metadata describing the selected media.
 */
async function downloadRemoteMedia(remote: RemoteMedia): Promise<void> {
    await mkdir(mediaDirectory, { recursive: true });
    const destinationPath = cachedPath(remote);
    const temporaryPath = path.join(mediaDirectory, `.downloading-${randomUUID()}.tmp`);

    try {
        const download = await fetch(
            new URL(remote.downloadUrl, serverUrl),
            { signal: AbortSignal.timeout(30 * 60 * 1000) },
        );

        if (!download.ok || !download.body)
            throw new Error(`media request returned ${download.status}`);

        const output = createWriteStream(temporaryPath, { flags: "wx" });

        await pipeline(Readable.from(download.body as AsyncIterable<Uint8Array>), output);
        const file = await stat(temporaryPath);

        if (Number(file.size) !== remote.size || await hashFile(temporaryPath) !== remote.sha256)
            throw new Error("download checksum or size did not match");

        await rename(temporaryPath, destinationPath);
        await writeFile(metadataPath, `${JSON.stringify(remote)}\n`, "utf8");
        logInfo(`Synced ${remote.filename} (${remote.size} bytes)`);
    } finally {
        await rm(temporaryPath, { force: true });
    }
}

/**
 * Fetches the latest selected media and keeps the cache when the server is unavailable.
 * @returns The selected or previously cached media.
 */
async function sync(): Promise<RemoteMedia | null> {
    try {
        const response = await fetch(`${serverUrl}/api/display/current`, { signal: AbortSignal.timeout(15000) });

        if (!response.ok)
            throw new Error(`metadata request returned ${response.status}`);

        const remote = await response.json() as RemoteMedia;
        const local = await localMetadata();

        const localFile = local === null ? null : await stat(cachedPath(local)).catch(() => null);

        if (local?.id === remote.id && local.sha256 === remote.sha256 && localFile !== null)
            return local;

        await downloadRemoteMedia(remote);

        return remote;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        logError(`Sync failed; keeping the current cached media: ${message}`);

        return localMetadata();
    }
}

/**
 * Serves the locally cached metadata for the display.
 * @param response - The outgoing HTTP response.
 */
async function serveLocalMetadata(response: ServerResponse): Promise<void> {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(await localMetadata()));
}

/**
 * Serves the playback page for the display.
 * @param response - The outgoing HTTP response.
 */
async function servePlaybackPage(response: ServerResponse): Promise<void> {
    response.setHeader("content-type", "text/html");
    response.end(await readFile(path.join(displayDirectory, "playback.html")));
}

/**
 * Parses a byte-range request for the current video.
 * @param rangeHeader - The Range header value from the request.
 * @param fileSize - The size of the requested file.
 * @returns The start and end positions for the requested video range, or null if the range is invalid.
 */
function parseVideoRange(rangeHeader: string, fileSize: number): Readonly<{
    contentLength: number;
    end: number;
    start: number;
}> | null {
    const match = (/^bytes=(\d*)-(\d*)$/u).exec(rangeHeader);

    if (!match)
        return null;

    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : fileSize - 1;

    if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start >= fileSize ||
        end < start
    )
        return null;

    const actualEnd = Math.min(end, fileSize - 1);

    return {
        contentLength: actualEnd - start + 1,
        end: actualEnd,
        start,
    };
}

/**
 * Sets response headers for video streaming.
 * @param response - The HTTP response to configure.
 */
function setVideoHeaders(response: ServerResponse): void {
    response.setHeader("cache-control", "no-cache");
    response.setHeader("accept-ranges", "bytes");
    response.setHeader("content-type", "video/mp4");
}

/**
 * Streams a complete cached video.
 * @param videoPath - Path to the cached video file.
 * @param fileSize - Byte count of the cached video.
 * @param response - HTTP response to stream into.
 */
function serveFullVideo(videoPath: string, fileSize: number, response: ServerResponse): void {
    response.setHeader("content-length", String(fileSize));
    response.writeHead(200);
    createReadStream(videoPath).pipe(response);
}

/**
 * Streams a requested byte range from a cached video.
 * @param videoPath - Path to the cached video file.
 * @param fileSize - Byte count of the cached video.
 * @param response - HTTP response to stream into.
 * @param range - The validated byte range.
 */
function serveVideoRange(
    videoPath: string,
    fileSize: number,
    response: ServerResponse,
    range: NonNullable<ReturnType<typeof parseVideoRange>>,
): void {
    response.setHeader("content-range", `bytes ${range.start}-${range.end}/${fileSize}`);
    response.setHeader("content-length", String(range.contentLength));
    response.writeHead(206);
    createReadStream(videoPath, { end: range.end, start: range.start }).pipe(response);
}

/**
 * Serves a cached video and its requested byte range.
 * @param request - The incoming request.
 * @param response - The outgoing response.
 * @param media - The cached video metadata.
 * @returns A promise that resolves after the response is written.
 */
async function serveVideo(request: IncomingMessage, response: ServerResponse, media: RemoteMedia): Promise<void> {
    const videoPath = cachedPath(media);
    const file = await stat(videoPath).catch(() => null);

    if (file === null) {
        response.writeHead(404);
        response.end();

        return;
    }

    const fileSize = Number(file.size);
    const rangeHeader = request.headers.range;

    setVideoHeaders(response);

    if (typeof rangeHeader !== "string" || rangeHeader.length === 0) {
        serveFullVideo(videoPath, fileSize, response);

        return;
    }

    const range = parseVideoRange(rangeHeader, fileSize);

    if (range === null) {
        response.setHeader("content-range", `bytes */${fileSize}`);
        response.writeHead(416);
        response.end();

        return;
    }

    serveVideoRange(videoPath, fileSize, response, range);
}

/**
 * Serves static playback routes.
 * @param requestPath - The requested URL path.
 * @param response - The outgoing response.
 * @returns Whether a route was handled.
 */
async function serveStaticRoute(requestPath: string, response: ServerResponse): Promise<boolean> {
    if (requestPath === "/local-metadata") {
        await serveLocalMetadata(response);

        return true;
    }

    if (requestPath === "/refresh") {
        const media = await sync();

        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(media));

        return true;
    }

    if (requestPath === "/" || requestPath === "/index.html") {
        await servePlaybackPage(response);

        return true;
    }

    if (requestPath === "/default-logo.svg") {
        response.setHeader("content-type", "image/svg+xml");
        createReadStream(path.join(displayDirectory, "default-logo.svg")).pipe(response);

        return true;
    }

    if (requestPath === "/default-inter.woff2") {
        response.setHeader("content-type", "font/woff2");
        createReadStream(path.join(displayDirectory, "default-inter.woff2")).pipe(response);

        return true;
    }

    return false;
}

/**
 * Writes a 404 response.
 * @param response - The outgoing response.
 */
function serveNotFound(response: ServerResponse): void {
    response.writeHead(404);
    response.end();
}

/**
 * Serves the currently cached media item.
 * @param request - The incoming request.
 * @param response - The outgoing response.
 * @param mediaId - The requested media ID.
 */
async function serveCachedMedia(request: IncomingMessage, response: ServerResponse, mediaId: string): Promise<void> {
    const media = await localMetadata();

    if (media?.id !== mediaId) {
        serveNotFound(response);

        return;
    }

    if (media.type === "video") {
        await serveVideo(request, response, media);

        return;
    }

    const file = cachedPath(media);
    const fileStats = await stat(file).catch(() => null);

    if (fileStats === null) {
        serveNotFound(response);

        return;
    }

    response.setHeader("cache-control", "no-cache");
    response.setHeader("content-type", media.mimeType);
    response.setHeader("content-length", String(fileStats.size));
    createReadStream(file).pipe(response);
}

/**
 * Serves cached metadata, playback HTML, and media files.
 * @param request - The incoming HTTP request.
 * @param response - The outgoing response.
 */
async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const requestPath = new URL(request.url ?? "/", "http://127.0.0.1").pathname;

    if (await serveStaticRoute(requestPath, response))
        return;

    const mediaMatch = (/^\/media\/([a-f0-9-]+)$/u).exec(requestPath);

    if (mediaMatch) {
        await serveCachedMedia(request, response, mediaMatch[1]);

        return;
    }

    serveNotFound(response);
}

await mkdir(root, { recursive: true });
await mkdir(mediaDirectory, { recursive: true });
createServer((request, response) => {
    void serve(request, response);
}).listen(port, "127.0.0.1", () => logInfo(`Playback server listening on ${port}`));
await sync();
setInterval(() => {
    sync().catch(() => undefined);
}, Number(process.env.RUGBY_DISPLAY_SYNC_SECONDS ?? 300) * 1000);
