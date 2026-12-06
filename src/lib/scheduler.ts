import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { createVideoThumbnail, readLegacyVideoMetadata, transcodeVideo } from "./video-processing";
import path from "node:path";

const storageDirectory = process.env.MATCHDAY_STORAGE_PATH ?? "/var/lib/rugby-display";
const mediaDirectory = path.join(storageDirectory, "media");
const statePath = path.join(storageDirectory, "scheduler.json");
const thumbnailGenerations = new Map<string, Promise<void>>();
const maximumAssetSize = 100 * 1024 * 1024;
const mediaRetentionMilliseconds = 24 * 60 * 60 * 1000;
const cleanupIntervalMilliseconds = 60 * 60 * 1000;
const allowedTypes = new Map([
    [".jpg", { mimeType: "image/jpeg", type: "image" as const }],
    [".jpeg", { mimeType: "image/jpeg", type: "image" as const }],
    [".png", { mimeType: "image/png", type: "image" as const }],
    [".html", { mimeType: "text/html", type: "html" as const }],
]);

export type DisplayMediaType = "html" | "image" | "video";

export type MediaItem = Readonly<{
    id: string;
    filename: string;
    mimeType: string;
    sha256: string;
    sourceSha256?: string;
    size: number;
    type: DisplayMediaType;
    uploadedAt: string;
    duration?: number;
}>;

export type MediaRegistration = Readonly<{ duplicate: boolean; media: MediaItem; }>;

export type ScheduleEntry = Readonly<{
    id: string;
    mediaId: string;
    startsAt: string;
    endsAt: string;
}>;

type SchedulerState = { media: MediaItem[]; schedule: ScheduleEntry[]; };

export type CurrentDisplayMedia = MediaItem & { downloadUrl: string; };
export type MediaByteRange = Readonly<{ end: number; start: number; }>;

/**
 * Builds the stored path for a media item.
 * @param media - The media item to resolve.
 * @returns Its path inside the media directory.
 */
function mediaFilePath(media: MediaItem): string {
    return path.join(mediaDirectory, `${media.id}${path.extname(media.filename).toLowerCase()}`);
}

/**
 * Builds the path to a video's generated preview image.
 * @param media - The media item whose thumbnail path is needed.
 * @returns The thumbnail path in the media directory.
 */
function thumbnailFilePath(media: MediaItem): string {
    return path.join(mediaDirectory, `${media.id}.thumbnail.jpg`);
}

/**
 * Deletes a media file and any generated video preview.
 * @param media - The media item to remove from disk.
 */
async function removeMediaFiles(media: MediaItem): Promise<void> {
    await thumbnailGenerations.get(media.id)?.catch(() => undefined);
    await Promise.all([
        rm(mediaFilePath(media), { force: true }),
        rm(thumbnailFilePath(media), { force: true }),
    ]);
}

/**
 * Calculates a file's SHA-256 digest.
 * @param filePath - The file to hash.
 * @returns The lowercase hexadecimal digest.
 */
async function hashFile(filePath: string): Promise<string> {
    const hash = createHash("sha256");

    for await (const chunk of createReadStream(filePath) as AsyncIterable<Uint8Array>)
        hash.update(chunk);

    return hash.digest("hex");
}

/**
 * Reads the persistent scheduler state and performs a one-time legacy video import.
 * @returns The current state, with the prior active video migrated when available.
 */
async function readState(): Promise<SchedulerState> {
    try {
        return JSON.parse(await readFile(statePath, "utf8")) as SchedulerState;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            throw error;

        const legacy = await readLegacyVideoMetadata();

        if (!legacy)
            return { media: [], schedule: [] };

        await mkdir(mediaDirectory, { recursive: true });
        const legacyPath = path.join(storageDirectory, "current.mp4");
        const legacyFile = await stat(legacyPath).catch(() => null);

        if (!legacyFile)
            return { media: [], schedule: [] };

        const media: MediaItem = { ...legacy, type: "video" };

        await copyFile(legacyPath, mediaFilePath(media));
        const migrated = { media: [media], schedule: [] };

        await mkdir(storageDirectory, { recursive: true });
        await writeFile(statePath, `${JSON.stringify(migrated, null, 2)}\n`, { flag: "wx" }).catch(() => undefined);

        return migrated;
    }
}

let writes = Promise.resolve();
let lastCleanupAt = 0;
const inProgressVideoUploads = new Map<string, Promise<MediaRegistration>>();

/**
 * Serializes a state mutation and atomically persists its result.
 * @template T - The callback return value type.
 * @param update - A callback that mutates scheduler state.
 * @returns The callback's return value after persistence completes.
 */
async function updateState<T>(update: (state: SchedulerState) => T): Promise<T> {
    let result!: T;
    const operation = writes.then(async () => {
        const state = await readState();

        result = update(state);
        await mkdir(storageDirectory, { recursive: true });
        const temporaryPath = `${statePath}.${randomUUID()}.tmp`;

        try {
            await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { flag: "wx" });
            await rename(temporaryPath, statePath);
        } finally {
            await rm(temporaryPath, { force: true });
        }
    });

    writes = operation.catch(() => undefined);
    await operation;

    return result;
}

/**
 * Sanitizes a user-provided filename for storage and display.
 * @param filename - The supplied filename.
 * @returns A safe basename.
 */
function safeFilename(filename: string): string {
    return path.basename(filename).replace(/[^a-zA-Z0-9._ -]/gu, "_").slice(0, 180) || "media";
}

/**
 * Lists media and schedule entries for the management UI.
 * @returns The current media library and schedule.
 */
export async function getSchedulerState(): Promise<SchedulerState> {
    await cleanupExpiredMedia();
    await deduplicateMedia();

    return readState();
}

/**
 * Removes byte-identical media entries while keeping schedule references on the first entry.
 */
async function deduplicateMedia(): Promise<void> {
    const current = await readState();
    const knownItems = new Set<string>();
    const hasDuplicates = current.media.some((media) => {
        const hashes = [media.sha256, media.sourceSha256].filter((hash): hash is string => hash !== undefined);
        const keys = hashes.map((hash) => `${media.type}:${hash}`);

        if (keys.some((key) => knownItems.has(key)))
            return true;

        for (const key of keys)
            knownItems.add(key);

        return false;
    });

    if (!hasDuplicates)
        return;

    const duplicates = await updateState((state) => {
        const canonicalItems = new Map<string, MediaItem>();
        const canonicalIds = new Map<string, string>();
        const removed: MediaItem[] = [];

        state.media = state.media.filter((media) => {
            if (media.sha256.length === 0)
                return true;

            const hashes = [media.sha256, media.sourceSha256].filter((hash): hash is string => hash !== undefined);
            const canonical = hashes
                .map((hash) => canonicalItems.get(`${media.type}:${hash}`))
                .find((item): item is MediaItem => item !== undefined);

            if (canonical === undefined) {
                for (const hash of hashes)
                    canonicalItems.set(`${media.type}:${hash}`, media);

                return true;
            }

            canonicalIds.set(media.id, canonical.id);

            for (const hash of hashes)
                canonicalItems.set(`${media.type}:${hash}`, canonical);

            removed.push(media);

            return false;
        });

        state.schedule = state.schedule.map((entry) => {
            const canonicalId = canonicalIds.get(entry.mediaId);

            return canonicalId === undefined ? entry : { ...entry, mediaId: canonicalId };
        });

        return removed;
    });

    await Promise.all(duplicates.map(removeMediaFiles));
}

/**
 * Finds media with a matching source-file or stored-file hash.
 * @param type - The media type to match.
 * @param sha256 - The SHA-256 hash of the candidate file.
 * @returns The duplicate item, if one exists.
 */
export async function findDuplicateMedia(type: DisplayMediaType, sha256: string): Promise<MediaItem | null> {
    if (type === "video") {
        const inProgress = inProgressVideoUploads.get(sha256);

        if (inProgress !== undefined) {
            try {
                return (await inProgress).media;
            } catch {
                // A failed transcode does not make the source hash a duplicate.
            }
        }
    }

    return findStoredDuplicateMedia(type, sha256);
}

/**
 * Looks for a matching source or optimized hash in persisted media.
 * @param type - The media type to match.
 * @param sha256 - The SHA-256 hash of the candidate file.
 * @returns The duplicate item, if one exists.
 */
async function findStoredDuplicateMedia(type: DisplayMediaType, sha256: string): Promise<MediaItem | null> {
    const state = await getSchedulerState();

    return state.media.find((media) => media.type === type &&
        (media.sha256 === sha256 || media.sourceSha256 === sha256)) ?? null;
}

/**
 * Adds a media item unless identical content of the same type is already registered.
 * @param media - The media item to register.
 * @returns The existing or newly registered item.
 */
async function registerMedia(media: MediaItem): Promise<MediaRegistration> {
    const registered = await updateState((state) => {
        const hashes = [media.sha256, media.sourceSha256];
        const duplicateIndex = state.media.findIndex((item) => item.type === media.type &&
            hashes.some((hash) => hash !== undefined && (item.sha256 === hash || item.sourceSha256 === hash)));

        if (duplicateIndex !== -1) {
            const duplicate = state.media[duplicateIndex];

            if (duplicate && duplicate.sourceSha256 === undefined && media.sourceSha256 !== undefined) {
                const updated = { ...duplicate, sourceSha256: media.sourceSha256 };

                state.media[duplicateIndex] = updated;

                return { duplicate: true, media: updated };
            }

            if (duplicate)
                return { duplicate: true, media: duplicate };
        }

        state.media.push(media);

        return { duplicate: false, media };
    });

    if (registered.media.id !== media.id)
        await removeMediaFiles(media);

    return registered;
}

/**
 * Removes expired schedule entries and old media not needed by future entries.
 * @param now - The server time used for cleanup decisions.
 */
async function cleanupExpiredMedia(now = Date.now()): Promise<void> {
    if (now - lastCleanupAt < cleanupIntervalMilliseconds)
        return;

    lastCleanupAt = now;
    const removed = await updateState((state) => {
        state.schedule = state.schedule.filter((entry) => Date.parse(entry.endsAt) + mediaRetentionMilliseconds >= now);
        const scheduledMedia = new Set(state.schedule.map((entry) => entry.mediaId));
        const oldMedia = state.media.filter((media) => {
            const retentionEndsAt = Date.parse(media.uploadedAt) + mediaRetentionMilliseconds;

            return retentionEndsAt < now && !scheduledMedia.has(media.id);
        });

        state.media = state.media.filter((media) => !oldMedia.some((expired) => expired.id === media.id));

        return oldMedia;
    });

    await Promise.all(removed.map(removeMediaFiles));
}

/**
 * Streams an uploaded static asset into a temporary file.
 * @param body - The incoming asset stream.
 * @param temporaryPath - The temporary path to write.
 * @returns The number of bytes written.
 */
async function writeStaticUpload(body: ReadableStream<Uint8Array>, temporaryPath: string): Promise<number> {
    const output = createWriteStream(temporaryPath, { flags: "wx" });
    let size = 0;

    for await (const chunk of body as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;

        if (size > maximumAssetSize)
            throw new Error("Images and HTML files must be 100 MB or smaller");

        if (!output.write(chunk)) {
            await new Promise<void>((resolve) => {
                output.once("drain", () => resolve());
            });
        }
    }

    await new Promise<void>((resolve, reject) => {
        output.once("error", reject);
        output.end(() => resolve());
    });

    return size;
}

/**
 * Checks that a temporary static asset matches its declared format.
 * @param pathToFile - The temporary upload path.
 * @param extension - The file extension selected by the user.
 * @param type - The validated media type.
 */
async function validateStaticContent(pathToFile: string, extension: string, type: DisplayMediaType): Promise<void> {
    if (type === "html") {
        const text = await readFile(pathToFile, "utf8");

        if (!(/^\s*(?:<!doctype\s+html|<html\b)/iu).test(text))
            throw new Error("HTML files must be complete standalone documents");

        return;
    }

    const signature = await readFile(pathToFile);
    const valid = extension === ".png"
        ? signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : signature.toString("hex", 0, 3) === "ffd8ff";

    if (!valid)
        throw new Error("The file contents do not match the image extension");
}

type StaticUploadRegistration = {
    descriptor: { mimeType: string; type: "html" | "image"; };
    destinationPath: string;
    filename: string;
    id: string;
    size: number;
    temporaryPath: string;
};

/**
 * Moves and registers a validated static upload.
 * @param options - The sanitized filename, media metadata, and file paths.
 * @returns The media registration result.
 */
async function registerStaticUpload(options: StaticUploadRegistration): Promise<MediaRegistration> {
    const { descriptor, destinationPath, filename, id, size, temporaryPath } = options;

    await rename(temporaryPath, destinationPath);
    const media: MediaItem = {
        filename,
        id,
        mimeType: descriptor.mimeType,
        sha256: await hashFile(destinationPath),
        size,
        type: descriptor.type,
        uploadedAt: new Date().toISOString(),
    };

    return registerMedia(media);
}

/**
 * Streams and registers an uploaded image or standalone HTML document.
 * @param body - The incoming file stream.
 * @param filename - The original filename.
 * @param contentLength - Optional request length.
 * @returns The new media-library item.
 */
export async function uploadStaticMedia(
    body: ReadableStream<Uint8Array>,
    filename: string,
    contentLength?: number,
): Promise<MediaRegistration> {
    const cleanName = safeFilename(filename);
    const extension = path.extname(cleanName).toLowerCase();
    const descriptor = allowedTypes.get(extension);

    if (!descriptor)
        throw new Error("Supported files are JPEG, PNG, and standalone HTML");

    if (contentLength !== undefined && contentLength > maximumAssetSize)
        throw new Error("Images and HTML files must be 100 MB or smaller");

    await mkdir(mediaDirectory, { recursive: true });
    const id = randomUUID();
    const destinationPath = path.join(mediaDirectory, `${id}${extension}`);
    const temporaryPath = `${destinationPath}.uploading`;

    try {
        const size = await writeStaticUpload(body, temporaryPath);

        await validateStaticContent(temporaryPath, extension, descriptor.type);

        return await registerStaticUpload({
            descriptor,
            destinationPath,
            filename: cleanName,
            id,
            size,
            temporaryPath,
        });
    } catch (error) {
        await rm(destinationPath, { force: true });
        throw error;
    } finally {
        await rm(temporaryPath, { force: true });
    }
}

/**
 * Transcodes and registers the MP4 after checking the hash against the media library.
 * @param body - The incoming MP4 stream.
 * @param filename - The original filename.
 * @param contentLength - The optional request length.
 * @param sourceSha256 - The hash of the original file.
 * @returns The registered video item.
 */
async function processVideoMedia(
    body: ReadableStream<Uint8Array>,
    filename: string,
    contentLength: number | undefined,
    sourceSha256: string,
): Promise<MediaRegistration> {
    const duplicate = await findStoredDuplicateMedia("video", sourceSha256);

    if (duplicate !== null)
        return { duplicate: true, media: duplicate };

    await mkdir(mediaDirectory, { recursive: true });
    const id = randomUUID();
    const cleanName = safeFilename(filename);
    const destinationPath = path.join(mediaDirectory, `${id}.mp4`);
    const metadata = await transcodeVideo(body, cleanName, contentLength, destinationPath, id);
    const thumbnailPath = path.join(mediaDirectory, `${id}.thumbnail.jpg`);

    try {
        await createVideoThumbnail(destinationPath, thumbnailPath);
    } catch {
        await rm(thumbnailPath, { force: true });
    }

    const media: MediaItem = {
        ...metadata,
        sourceSha256,
        type: "video",
    };

    try {
        const registered = await registerMedia(media);

        return registered;
    } catch (error) {
        await rm(destinationPath, { force: true });
        throw error;
    }
}

/**
 * Uploads and optimizes an MP4 once per source hash, returning the existing item for duplicates.
 * @param body - The incoming MP4 stream.
 * @param filename - The original filename.
 * @param contentLength - The optional request length.
 * @param sourceSha256 - The hash of the original file.
 * @returns The registered video item.
 */
export async function uploadVideoMedia(
    body: ReadableStream<Uint8Array>,
    filename: string,
    contentLength: number | undefined,
    sourceSha256: string,
): Promise<MediaRegistration> {
    if (!(/^[a-f0-9]{64}$/u).test(sourceSha256))
        throw new Error("A valid source file SHA-256 hash is required");

    const activeUpload = inProgressVideoUploads.get(sourceSha256);

    if (activeUpload !== undefined)
        return activeUpload;

    const upload = processVideoMedia(body, filename, contentLength, sourceSha256);

    inProgressVideoUploads.set(sourceSha256, upload);

    try {
        return await upload;
    } finally {
        if (inProgressVideoUploads.get(sourceSha256) === upload)
            inProgressVideoUploads.delete(sourceSha256);
    }
}

/**
 * Adds or edits a non-overlapping schedule entry.
 * @param input - Entry media and absolute time range.
 * @param id - Existing entry ID when editing.
 * @returns The saved schedule entry.
 */
export async function saveScheduleEntry(
    input: Pick<ScheduleEntry, "endsAt" | "mediaId" | "startsAt">,
    id?: string,
): Promise<ScheduleEntry> {
    const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

    if (!instantPattern.test(input.startsAt) || !instantPattern.test(input.endsAt))
        throw new Error("Start and end times must include an explicit timezone");

    const startsAt = Date.parse(input.startsAt);
    const endsAt = Date.parse(input.endsAt);

    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt >= endsAt)
        throw new Error("A valid start time before the end time is required");

    if (startsAt <= Date.now() || endsAt <= Date.now())
        throw new Error("Start and end times must both be in the future");

    return updateState((state) => {
        if (!state.media.some((media) => media.id === input.mediaId))
            throw new Error("The selected media item does not exist");

        if (id !== undefined && !state.schedule.some((entry) => entry.id === id))
            throw new Error("The schedule entry does not exist");

        const conflict = state.schedule.some((entry) => {
            if (id !== undefined && entry.id === id)
                return false;

            const otherStart = Date.parse(entry.startsAt);
            const otherEnd = Date.parse(entry.endsAt);

            return startsAt < otherEnd && otherStart < endsAt;
        });

        if (conflict)
            throw new Error("Schedule entries cannot overlap");

        const entryId = id ?? randomUUID();
        const entry = {
            ...input,
            endsAt: new Date(endsAt).toISOString(),
            id: entryId,
            startsAt: new Date(startsAt).toISOString(),
        };
        const existingIndex = state.schedule.findIndex((candidate) => candidate.id === entryId);

        if (existingIndex === -1)
            state.schedule.push(entry);
        else
            state.schedule[existingIndex] = entry;

        state.schedule.sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));

        return entry;
    });
}

/**
 * Removes a schedule entry.
 * @param id - The identifier returned for a schedule entry.
 */
export async function deleteScheduleEntry(id: string): Promise<void> {
    await updateState((state) => {
        state.schedule = state.schedule.filter((entry) => entry.id !== id);
    });
}

/**
 * Deletes a media item only when it has no schedule references.
 * @param id - The identifier returned for an uploaded media item.
 */
export async function deleteMedia(id: string): Promise<void> {
    const media = await updateState((state) => {
        if (state.schedule.some((entry) => entry.mediaId === id))
            throw new Error("Remove this media from the schedule before deleting it");

        const index = state.media.findIndex((item) => item.id === id);

        if (index === -1)
            throw new Error("Media item not found");

        const [deleted] = state.media.splice(index, 1);

        if (!deleted)
            throw new Error("Media item not found");

        return deleted;
    });

    await removeMediaFiles(media);
}

/**
 * Resolves the item active at the supplied instant.
 * @param now - The authoritative server time.
 * @returns The scheduled media or repository default page metadata.
 */
export async function getCurrentDisplayMedia(now = Date.now()): Promise<CurrentDisplayMedia> {
    await cleanupExpiredMedia(now);
    const state = await readState();
    const entry = state.schedule.find((candidate) => {
        const startsAt = Date.parse(candidate.startsAt);
        const endsAt = Date.parse(candidate.endsAt);

        return startsAt <= now && now < endsAt;
    });

    if (entry) {
        const media = state.media.find((item) => item.id === entry.mediaId);

        if (media)
            return { ...media, downloadUrl: `/api/display/media/${encodeURIComponent(media.id)}` };
    }

    const defaultPath = path.join(process.cwd(), "public", "default-display.html");
    const file = await stat(defaultPath);

    return {
        downloadUrl: "/default-display.html",
        filename: "default-display.html",
        id: "default-display",
        mimeType: "text/html",
        sha256: await hashFile(defaultPath),
        size: Number(file.size),
        type: "html",
        uploadedAt: "1970-01-01T00:00:00.000Z",
    };
}

/**
 * Streams stored media by ID.
 * @param id - The identifier provided by the display API.
 * @param range - Optional byte range to stream from the media file.
 * @returns Media metadata and a file stream, or null if missing.
 */
export async function openMedia(
    id: string,
    range?: MediaByteRange,
): Promise<{ media: MediaItem; size: number; stream: ReturnType<typeof createReadStream>; } | null> {
    const media = (await readState()).media.find((item) => item.id === id);

    if (!media)
        return null;

    const file = await stat(mediaFilePath(media)).catch(() => null);

    if (file === null)
        return null;

    const filePath = mediaFilePath(media);
    const stream = range === undefined
        ? createReadStream(filePath)
        : createReadStream(filePath, { end: range.end, start: range.start });

    return { media, size: Number(file.size), stream };
}

/**
 * Opens the generated thumbnail for a video library item.
 * @param id - The media identifier.
 * @returns The thumbnail stream, or null when no thumbnail exists.
 */
export async function openMediaThumbnail(id: string): Promise<ReturnType<typeof createReadStream> | null> {
    const media = (await readState()).media.find((item) => item.id === id && item.type === "video");

    if (!media)
        return null;

    const thumbnailPath = thumbnailFilePath(media);
    let generation = thumbnailGenerations.get(id);

    if (generation === undefined) {
        const temporaryPath = path.join(mediaDirectory, `.${id}.${randomUUID()}.thumbnail.jpg`);

        generation = Promise.resolve().then(async () => {
            try {
                if (await stat(thumbnailPath).catch(() => null) !== null)
                    return;

                if (await stat(mediaFilePath(media)).catch(() => null) === null)
                    throw new Error("The video file is missing");

                await createVideoThumbnail(mediaFilePath(media), temporaryPath);

                if (!(await readState()).media.some((item) => item.id === id))
                    throw new Error("The video was deleted while its thumbnail was being generated");

                const temporaryFile = await stat(temporaryPath);

                if (temporaryFile.size === 0)
                    throw new Error("The generated video thumbnail is empty");

                await rename(temporaryPath, thumbnailPath);
            } finally {
                await rm(temporaryPath, { force: true });
            }
        }).finally(() => thumbnailGenerations.delete(id));
        thumbnailGenerations.set(id, generation);
    }

    try {
        await generation;
    } catch {
        return null;
    }

    return await stat(thumbnailPath).catch(() => null) === null ? null : createReadStream(thumbnailPath);
}
