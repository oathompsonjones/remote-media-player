"use client";

import { useCallback, useEffect, useState } from "react";
import type { UploadCallbacks } from "./upload-media";
import type { UploadProgress } from "./types";
import { uploadMediaFile } from "./upload-media";

type UseMediaUploadOptions = {
    onError: (message: string) => void;
    refresh: () => Promise<void>;
};

type UseMediaUploadResult = { busy: boolean; progress: UploadProgress; upload: (file: File) => void; };

/**
 * Owns media upload and video optimisation progress, including reconnecting page state.
 * @param options - Refresh the library and display errors after operations.
 * @returns Upload state and the upload action.
 */
export function useMediaUpload(options: UseMediaUploadOptions): UseMediaUploadResult {
    const { onError, refresh } = options;
    const [busy, setBusy] = useState(false);
    const [hashing, setHashing] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [serverProcessing, setServerProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [phase, setPhase] = useState("");

    useEffect(() => {
        const progressSource = new EventSource("/api/management/progress");
        let refreshTimer: ReturnType<typeof setTimeout> | undefined;

        progressSource.onmessage = (message: MessageEvent<string>): void => {
            try {
                const update = JSON.parse(message.data) as { error?: string; progress: number; state: string; };

                if (update.state === "uploading" || update.state === "optimising") {
                    setServerProcessing(true);
                    setPhase(update.state === "uploading" ? "Preparing video" : "Optimising video for display");
                    setProgress(update.progress);
                } else if (update.state === "active") {
                    setServerProcessing(false);

                    if (!uploading) {
                        setPhase("");
                        setProgress(0);
                        refreshTimer = setTimeout(() => {
                            refresh().catch((reason: unknown) => onError(
                                reason instanceof Error ? reason.message : String(reason),
                            ));
                        }, 250);
                    }
                } else if (update.state === "error") {
                    setServerProcessing(false);

                    if (!uploading) {
                        setPhase("");
                        setProgress(0);
                        onError(update.error ?? "Video processing failed");
                    }
                }
            } catch {
                // Ignore malformed progress events.
            }
        };

        return (): void => {
            progressSource.close();

            if (refreshTimer !== undefined)
                clearTimeout(refreshTimer);
        };
    }, [onError, refresh, uploading]);

    const startUpload = useCallback(async (file: File): Promise<void> => {
        setBusy(true);
        onError("");
        setProgress(0);

        const callbacks: UploadCallbacks = {
            onHashing: setHashing,
            onPhase: setPhase,
            onProgress: setProgress,
            onUploading: setUploading,
        };

        try {
            const duplicate = await uploadMediaFile(file, callbacks);

            if (duplicate)
                onError(`${file.name} already exists in the media library. It was not uploaded again.`);

            await refresh();
        } catch (reason) {
            onError(reason instanceof Error ? reason.message : "Upload failed");
        } finally {
            setHashing(false);
            setUploading(false);
            setPhase("");
            setProgress(0);
            setBusy(false);
        }
    }, [onError, refresh]);

    const upload = useCallback((file: File): void => {
        void startUpload(file);
    }, [startUpload]);

    return { busy, progress: { hashing, phase, progress, serverProcessing, uploading }, upload };
}
