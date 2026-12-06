"use client";

import { Box, Typography } from "@mui/material";
import type { MediaItem } from "./types";
import { MediaRowActions } from "./media-row-actions";
import { MediaThumbnail } from "./media-thumbnail";
import type { ReactNode } from "react";
import { useCallback } from "react";

type MediaRowProps = {
    readonly busy: boolean;
    readonly isScheduled: boolean;
    readonly media: MediaItem;
    readonly handleDelete: (mediaId: string) => void;
};

/**
 * Renders one item in the media library.
 * @param props - Media row state and actions.
 * @returns The asset details and delete control.
 */
export function MediaRow(props: MediaRowProps): ReactNode {
    const { busy, handleDelete: deleteMedia, isScheduled, media } = props;
    const handleDelete = useCallback(() => deleteMedia(media.id), [deleteMedia, media.id]);

    return (
        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, minWidth: 0, overflow: "hidden" }}>
            <MediaThumbnail media={media} />
            <Box sx={{ p: 1.5 }}>
                <Typography noWrap title={media.filename}>{media.filename}</Typography>
                <Typography color="text.secondary" variant="caption">
                    {media.type} · {(media.size / 1024 / 1024).toFixed(1)} MB
                </Typography>
                <MediaRowActions
                    busy={busy} filename={media.filename} isScheduled={isScheduled} mediaId={media.id}
                    onDelete={handleDelete}
                />
            </Box>
        </Box>
    );
}
