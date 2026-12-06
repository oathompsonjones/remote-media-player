"use client";

import { Code, Description, Image, Movie } from "@mui/icons-material";
import { useCallback, useState } from "react";
import { Box } from "@mui/material";
import type { MediaItem } from "./types";
import type { ReactNode } from "react";

type MediaThumbnailProps = { readonly compact?: boolean; readonly media: MediaItem | undefined; };

/**
 * Shows an image or video preview, with a type icon when no preview is available.
 * @param props - The media and optional compact layout.
 * @returns A fixed-ratio thumbnail.
 */
export function MediaThumbnail(props: MediaThumbnailProps): ReactNode {
    const { compact = false, media } = props;
    const [previewFailed, setPreviewFailed] = useState(false);
    const hasPreview = media !== undefined && (media.type === "image" || media.type === "video");
    const previewUrl = getPreviewUrl(media);
    const ThumbnailIcon = getThumbnailIcon(media);
    const handlePreviewError = useCallback((): void => setPreviewFailed(true), []);

    return (
        <Box
            aria-hidden="true"
            sx={{
                alignItems: "center",
                aspectRatio: "16 / 9",
                bgcolor: "action.hover",
                color: "text.secondary",
                display: "flex",
                flex: "0 0 auto",
                height: compact ? 56 : "auto",
                justifyContent: "center",
                overflow: "hidden",
                width: compact ? 88 : "100%",
            }}
        >
            {hasPreview && !previewFailed
                ? (
                    <Box
                        alt="" component="img" onError={handlePreviewError}
                        src={previewUrl} sx={{ height: "100%", objectFit: "cover", width: "100%" }}
                    />
                )
                : <ThumbnailIcon fontSize={compact ? "medium" : "large"} />}
        </Box>
    );
}

/**
 * Resolves the image source for previewable media.
 * @param media - The media item to preview.
 * @returns The preview endpoint, or an empty string for icon-only media.
 */
function getPreviewUrl(media: MediaItem | undefined): string {
    if (media?.type === "video")
        return `/api/management/media/${encodeURIComponent(media.id)}/thumbnail`;

    if (media?.type === "image")
        return `/api/display/media/${encodeURIComponent(media.id)}`;

    return "";
}

/**
 * Chooses a fallback icon for media without an image preview.
 * @param media - The media item to represent.
 * @returns An icon component.
 */
function getThumbnailIcon(media: MediaItem | undefined): typeof Description {
    if (media?.type === "image")
        return Image;

    if (media?.type === "video")
        return Movie;

    if (media?.type === "html")
        return Code;

    return Description;
}
