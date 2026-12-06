"use client";

import { Box, Typography } from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { useCallback } from "react";

export type CurrentMedia = {
    downloadUrl: string;
    filename: string;
    id: string;
    sha256: string;
    type: "html" | "image" | "video";
};

type CurrentMediaContentProps = {
    readonly error: string;
    readonly handleVideoEnded: () => void;
    readonly handleVideoError: () => void;
    readonly media: CurrentMedia | null;
    readonly videoRef: RefObject<HTMLVideoElement | null>;
};

/**
 * Renders the current asset or a playback status message.
 * @param props - The selected media and playback handlers.
 * @returns The active content.
 */
export function CurrentMediaContent(props: CurrentMediaContentProps): ReactNode {
    const { error, handleVideoEnded, handleVideoError, media, videoRef } = props;
    const handleEnded = useCallback((): void => handleVideoEnded(), [handleVideoEnded]);

    if (error.length > 0)
        return <Typography color="white" role="status">{error}</Typography>;

    if (media === null)
        return <Typography color="white" role="status">Loading current display…</Typography>;

    if (media.type === "video") {
        return (
            <Box
                autoPlay component="video" controls key={`${media.id}:${media.sha256}`} muted
                onEnded={handleEnded} onError={handleVideoError} playsInline ref={videoRef}
                src={media.downloadUrl}
                sx={{ height: "100%", objectFit: "contain", width: "100%" }}
            />
        );
    }

    if (media.type === "image") {
        return (
            <Box
                alt={media.filename} component="img" src={media.downloadUrl}
                sx={{ height: "100%", objectFit: "contain", width: "100%" }}
            />
        );
    }

    return (
        <Box
            component="iframe" src={media.downloadUrl}
            sx={{ bgcolor: "white", border: 0, height: "100%", width: "100%" }} title={media.filename}
        />
    );
}
