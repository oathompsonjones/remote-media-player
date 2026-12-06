"use client";

import { Box, IconButton, Tooltip } from "@mui/material";
import { Delete, Download } from "@mui/icons-material";
import type { ReactNode } from "react";
import { mediaDeleteTooltip } from "./types";

type MediaRowActionsProps = {
    readonly busy: boolean;
    readonly filename: string;
    readonly isScheduled: boolean;
    readonly mediaId: string;
    readonly onDelete: () => void;
};

/**
 * Renders download and delete controls for a media card.
 * @param props - The media identity and action states.
 * @returns The card action row.
 */
export function MediaRowActions(props: MediaRowActionsProps): ReactNode {
    const { busy, filename, isScheduled, mediaId, onDelete } = props;

    return (
        <Box sx={{ alignItems: "center", display: "flex", justifyContent: "flex-end", mt: 0.5 }}>
            <IconButton
                aria-label={`Download ${filename}`} component="a"
                href={`/api/management/media/${encodeURIComponent(mediaId)}/download`}
            >
                <Download />
            </IconButton>
            <Tooltip title={mediaDeleteTooltip(isScheduled, busy)}>
                <span>
                    <IconButton aria-label={`Delete ${filename}`} disabled={busy || isScheduled} onClick={onDelete}>
                        <Delete />
                    </IconButton>
                </span>
            </Tooltip>
        </Box>
    );
}
