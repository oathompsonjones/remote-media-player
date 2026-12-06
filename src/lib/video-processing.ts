import { createReadStream, createWriteStream } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const storageDirectory = process.env.MATCHDAY_STORAGE_PATH ?? "/var/lib/rugby-display";
const temporaryDirectory = path.join(storageDirectory, ".uploading");
const metadataPath = path.join(storageDirectory, "metadata.json");

export const maximumVideoSize = 5 * 1024 * 1024 * 1024;
export type VideoMetadata = {
    id: string;
    filename: string;
    size: number;
    mimeType: "video/mp4";
    uploadedAt: string;
    duration?: number;
    width?: number;
    height?: number;
    videoCodec?: string;
    audioCodec?: string;
    sha256: string;
};

export type VideoProcessingProgress = {
    readonly state: "active" | "error" | "idle" | "optimising" | "uploading";
    readonly progress: number;
    readonly error?: string;
    readonly metadata?: VideoMetadata;
};

type ProgressListener = (progress: VideoProcessingProgress) => void;

let currentProgress: VideoProcessingProgress = {
    progress: 0,
    state: "idle",
};

const progressListeners = new Set<ProgressListener>();

/**
 * Gets the current video processing progress.
 * @returns The current progress.
 */
export function getVideoProcessingProgress(): VideoProcessingProgress {
    return currentProgress;
}

/**
 * Subscribes to video processing progress.
 * @param listener - The progress listener to subscribe to.
 * @returns A function that removes the listener.
 */
export function subscribeVideoProgress(listener: ProgressListener): () => void {
    progressListeners.add(listener);

    return (): void => {
        progressListeners.delete(listener);
    };
}

/**
 * Publishes video processing progress.
 * @param progress - The new progress.
 */
function publishVideoProcessingProgress(progress: VideoProcessingProgress): void {
    currentProgress = progress;

    for (const listener of progressListeners)
        listener(progress);
}

/**
 * Reads legacy video metadata for migration into the media library.
 * @returns The legacy metadata, or null when no metadata exists.
 */
export async function readLegacyVideoMetadata(): Promise<VideoMetadata | null> {
    try {
        return JSON.parse(await readFile(metadataPath, "utf8")) as VideoMetadata;
    } catch {
        return null;
    }
}

/**
 * Calculates a file's SHA-256 digest.
 * @param filePath - The file to hash.
 * @returns The hexadecimal digest.
 */
async function sha256File(filePath: string): Promise<string> {
    const hash = createHash("sha256");

    for await (const chunk of createReadStream(filePath) as AsyncIterable<Uint8Array>)
        hash.update(chunk);

    return hash.digest("hex");
}

type ProbeStream = Readonly<Record<string, number | string | undefined>>;

type Probe = {
    readonly format?: {
        readonly duration?: string;
    };
    readonly streams?: ProbeStream[];
};

/**
 * Extracts video details with ffprobe.
 * @param filePath - The video to inspect.
 * @returns The discovered media details.
 */
async function inspectVideo(
    filePath: string,
): Promise<Pick<VideoMetadata, "audioCodec" | "duration" | "height" | "videoCodec" | "width">> {
    const { stdout } = await execFileAsync("ffprobe", [
        "-protocol_whitelist",
        "file",
        "-f",
        "mov,mp4",
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,codec_name,width,height",
        "-of",
        "json",
        filePath,
    ]);
    const probe = JSON.parse(stdout) as Probe;
    const video = probe.streams?.find((stream) => stream.codec_type === "video");
    const audio = probe.streams?.find((stream) => stream.codec_type === "audio");
    const duration = probe.format?.duration;
    const parsedDuration = duration === undefined ? undefined : Number(duration);
    const audioCodec = audio?.codec_name;
    const videoCodec = video?.codec_name;
    const height = video?.height;
    const width = video?.width;

    if (typeof videoCodec !== "string" || typeof width !== "number" || typeof height !== "number")
        throw new Error("The file does not contain a usable video stream");

    return {
        ...parsedDuration !== undefined && Number.isFinite(parsedDuration) && parsedDuration > 0
            ? { duration: parsedDuration }
            : {},
        height,
        videoCodec,
        width,
        ...typeof audioCodec === "string" ? { audioCodec } : {},
    };
}

/**
 * Re-encodes a video for smooth playback on the kiosk display.
 * Matches the ffmpeg settings verified to fix stutter on the Raspberry Pi player.
 * @param inputPath - The uploaded source file.
 * @param outputPath - The destination for the re-encoded file.
 * @param duration - The input video duration in seconds.
 */
async function transcodeForDisplay(inputPath: string, outputPath: string, duration?: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const process = spawn("ffmpeg", [
            "-y",
            "-protocol_whitelist",
            "file",
            "-f",
            "mov,mp4",
            "-i",
            inputPath,
            "-vf",
            "fps=25",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "23",
            "-profile:v",
            "high",
            "-level",
            "4.0",
            "-pix_fmt",
            "yuv420p",
            "-an",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
            "-progress",
            "pipe:1",
            "-nostats",
            outputPath,
        ], { stdio: ["ignore", "pipe", "pipe"] });

        const progressReader = createInterface({ input: process.stdout });

        let stderr = "";
        let settled = false;

        process.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString();

            if (stderr.length > 16_384)
                stderr = stderr.slice(-16_384);
        });

        progressReader.on("line", (line: string): void => {
            const separator = line.indexOf("=");

            if (separator === -1)
                return;

            const key = line.slice(0, separator);
            const value = line.slice(separator + 1);

            if (key !== "out_time_us" || duration === undefined || duration <= 0)
                return;

            const outputTime = Number(value) / 1_000_000;

            if (!Number.isFinite(outputTime))
                return;

            const progress = Math.min(95, Math.max(0, Math.round(outputTime / duration * 95)));

            publishVideoProcessingProgress({ progress, state: "optimising" });
        });

        process.once("error", (error: Error): void => {
            if (settled)
                return;

            settled = true;
            progressReader.close();
            reject(error);
        });

        process.once("close", (code: number | null): void => {
            if (settled)
                return;

            settled = true;
            progressReader.close();

            if (code === 0) {
                publishVideoProcessingProgress({ progress: 95, state: "optimising" });
                resolve();
            } else {
                reject(new Error(stderr.trim() || `ffmpeg exited with code ${code ?? "unknown"}`));
            }
        });
    });
}

/**
 * Streams an upload body to disk, enforcing the maximum size.
 * @param body - The incoming video stream.
 * @param destinationPath - The file to write to.
 * @param contentLength - The optional content length of the upload.
 */
async function writeUploadToDisk(
    body: ReadableStream<Uint8Array>,
    destinationPath: string,
    contentLength?: number,
): Promise<void> {
    const output = createWriteStream(destinationPath, { flags: "wx" });
    let written = 0;
    let lastProgress = -1;

    publishVideoProcessingProgress({ progress: 0, state: "uploading" });

    for await (const chunk of body as AsyncIterable<Uint8Array> & ReadableStream<Uint8Array>) {
        written += chunk.byteLength;

        if (written > maximumVideoSize)
            throw new Error("The video exceeds the 5 GB limit");

        if (contentLength !== undefined && contentLength > 0) {
            const progress = Math.min(100, Math.round(written / contentLength * 100));

            if (progress !== lastProgress) {
                lastProgress = progress;
                publishVideoProcessingProgress({ progress, state: "uploading" });
            }
        }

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

    if (lastProgress < 100)
        publishVideoProcessingProgress({ progress: 100, state: "uploading" });
}

/**
 * Optimises a staged video and registers it at its permanent path.
 * @param uploadedPath - Path to the original uploaded video.
 * @param transcodedPath - Temporary path for the optimised result.
 * @param filename - The original filename shown in the library.
 * @param destinationPath - Permanent path for the optimised video.
 * @param mediaId - The identifier used for the media-library item.
 * @returns Metadata for the optimised video.
 */
async function transcodeUploadedVideo(
    uploadedPath: string,
    transcodedPath: string,
    filename: string,
    destinationPath: string,
    mediaId: string,
): Promise<VideoMetadata> {
    publishVideoProcessingProgress({ progress: 0, state: "optimising" });
    const inputDetails = await inspectVideo(uploadedPath);

    try {
        await transcodeForDisplay(uploadedPath, transcodedPath, inputDetails.duration);
    } catch (error) {
        process.stderr.write(`Video transcode failed: ${String(error)}\n`);
        throw new Error("The video could not be optimised for the display");
    }

    publishVideoProcessingProgress({ progress: 96, state: "optimising" });

    const details = await inspectVideo(transcodedPath);

    publishVideoProcessingProgress({ progress: 97, state: "optimising" });

    const { size } = await stat(transcodedPath);

    publishVideoProcessingProgress({ progress: 98, state: "optimising" });

    const metadata: VideoMetadata = {
        ...details,
        filename: path.basename(filename).replace(/[^a-zA-Z0-9._ -]/gu, "_") || "uploaded-video.mp4",
        id: mediaId,
        mimeType: "video/mp4",
        sha256: await sha256File(transcodedPath),
        size,
        uploadedAt: new Date().toISOString(),
    };

    publishVideoProcessingProgress({ progress: 99, state: "optimising" });
    await rename(transcodedPath, destinationPath);
    publishVideoProcessingProgress({ metadata, progress: 100, state: "active" });

    return metadata;
}

/**
 * Validates, stages, and optimises an uploaded MP4 for the display library.
 * @param body - The incoming video stream.
 * @param filename - The original uploaded filename.
 * @param contentLength - Optional request content length.
 * @param destinationPath - Permanent path for the optimised video.
 * @param mediaId - The identifier used for the media-library item.
 * @returns Metadata for the optimised video.
 */
export async function transcodeVideo(
    body: ReadableStream<Uint8Array>,
    filename: string,
    contentLength: number | undefined,
    destinationPath: string,
    mediaId: string,
): Promise<VideoMetadata> {
    if (!filename.toLowerCase().endsWith(".mp4"))
        throw new Error("Only MP4 files are accepted");

    if (contentLength !== undefined && contentLength > maximumVideoSize)
        throw new Error("The video exceeds the 5 GB limit");

    await mkdir(temporaryDirectory, { recursive: true });
    const uploadedPath = path.join(temporaryDirectory, `${crypto.randomUUID()}.upload.tmp`);
    const transcodedPath = path.join(temporaryDirectory, `${crypto.randomUUID()}.mp4.tmp`);

    try {
        await writeUploadToDisk(body, uploadedPath, contentLength);

        return await transcodeUploadedVideo(uploadedPath, transcodedPath, filename, destinationPath, mediaId);
    } catch (error) {
        publishVideoProcessingProgress({
            error: error instanceof Error
                ? error.message
                : "Upload failed; the existing video remains active",
            progress: 0,
            state: "error",
        });

        throw error;
    } finally {
        await rm(uploadedPath, { force: true });
        await rm(transcodedPath, { force: true });
    }
}

/**
 * Creates a compact JPEG preview from an optimized MP4.
 * @param videoPath - The optimized video file.
 * @param thumbnailPath - The destination JPEG file.
 * @param seekSeconds - The timestamp in the video to capture the thumbnail from.
 */
async function extractThumbnail(videoPath: string, thumbnailPath: string, seekSeconds: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const process = spawn("ffmpeg", [
            "-y",
            "-ss",
            seekSeconds,
            "-protocol_whitelist",
            "file",
            "-f",
            "mov,mp4",
            "-i",
            videoPath,
            "-frames:v",
            "1",
            "-vf",
            "scale=480:270:force_original_aspect_ratio=decrease",
            "-q:v",
            "4",
            thumbnailPath,
        ], { stdio: "ignore" });

        process.once("error", reject);
        process.once("close", (code: number | null): void => {
            if (code !== 0) {
                reject(new Error(`ffmpeg thumbnail generation exited with code ${code ?? "unknown"}`));

                return;
            }

            stat(thumbnailPath).then((file) => {
                if (file.size > 0)
                    resolve();
                else
                    reject(new Error("ffmpeg produced no thumbnail frame"));
            }).catch(reject);
        });
    });
}

/**
 * Creates a video thumbnail, attempting to capture a frame at 5 seconds,
 * and falling back to 0 seconds if the first attempt fails.
 * @param videoPath - The source video file.
 * @param thumbnailPath - The destination JPEG file.
 */
export async function createVideoThumbnail(videoPath: string, thumbnailPath: string): Promise<void> {
    try {
        await extractThumbnail(videoPath, thumbnailPath, "5");
    } catch {
        await rm(thumbnailPath, { force: true });
        await extractThumbnail(videoPath, thumbnailPath, "0");
    }
}
