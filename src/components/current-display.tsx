"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import type { CurrentMedia } from "./current-media-content";
import { CurrentMediaContent } from "./current-media-content";
import type { ReactNode } from "react";

/**
 * Renders and refreshes the current scheduled media in a browser.
 * @returns A full-screen media player.
 */
export function CurrentDisplay(): ReactNode {
    const [media, setMedia] = useState<CurrentMedia | null>(null);
    const [error, setError] = useState("");
    const videoRef = useRef<HTMLVideoElement>(null);

    const getCurrentMedia = useCallback(async (): Promise<CurrentMedia> => {
        const response = await fetch("/api/display/current", { cache: "no-store" });

        if (!response.ok)
            throw new Error("Could not load the current display media");

        return await response.json() as CurrentMedia;
    }, []);

    const refresh = useCallback(async (): Promise<void> => {
        try {
            const latest = await getCurrentMedia();

            setMedia((current) => (current?.id === latest.id && current.sha256 === latest.sha256 ? current : latest));
            setError("");
        } catch {
            setError("Could not load the current display media. Retrying shortly.");
        }
    }, [getCurrentMedia]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;

        if (media?.type !== "video" || error.length > 0) {
            const delay = media === null || error.length > 0 ? 5000 : 30_000;

            timer = setTimeout(() => {
                void refresh();
            }, delay);
        }

        return (): void => {
            if (timer !== undefined)
                clearTimeout(timer);
        };
    }, [error, media, refresh]);

    const checkVideoEnd = useCallback(async (): Promise<void> => {
        try {
            const latest = await getCurrentMedia();

            if (latest.id !== media?.id || latest.sha256 !== media.sha256) {
                setMedia(latest);

                return;
            }

            const video = videoRef.current;

            if (video) {
                video.currentTime = 0;
                await video.play();
            }

            setError("");
        } catch {
            setError("Could not check for the next display item. Retrying shortly.");
        }
    }, [getCurrentMedia, media]);

    const handleVideoEnded = useCallback((): void => {
        void checkVideoEnd();
    }, [checkVideoEnd]);
    const handleVideoError = useCallback((): void => {
        setError("The current video could not be played. Retrying shortly.");
    }, []);

    return (
        <Box sx={{
            alignItems: "center",
            bgcolor: "#000",
            display: "flex",
            height: "100dvh",
            inset: 0,
            justifyContent: "center",
            position: "fixed",
            width: "100vw",
        }}
        >
            <CurrentMediaContent
                error={error} handleVideoEnded={handleVideoEnded} handleVideoError={handleVideoError}
                media={media} videoRef={videoRef}
            />
        </Box>
    );
}
