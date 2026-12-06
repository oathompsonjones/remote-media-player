"use client";

import { Box, IconButton, Typography } from "@mui/material";
import { Delete, Edit } from "@mui/icons-material";
import type { MediaItem, ScheduleEntry } from "./types";
import { MediaThumbnail } from "./media-thumbnail";
import type { ReactNode } from "react";
import { displayDate } from "./types";
import { useCallback } from "react";

type ScheduleRowProps = {
    readonly busy: boolean;
    readonly entry: ScheduleEntry;
    readonly filename: string;
    readonly media: MediaItem | undefined;
    readonly handleDelete: (entryId: string) => void;
    readonly handleEdit: (entry: ScheduleEntry) => void;
};

/**
 * Renders a schedule entry and its edit and delete controls.
 * @param props - The schedule entry and its action handlers.
 * @returns The scheduled asset, time range, and controls.
 */
export function ScheduleRow(props: ScheduleRowProps): ReactNode {
    const { busy, entry, filename, media, handleDelete: deleteEntry, handleEdit: editEntry } = props;
    const handleEdit = useCallback(() => editEntry(entry), [editEntry, entry]);
    const handleDelete = useCallback(() => deleteEntry(entry.id), [deleteEntry, entry.id]);

    return (
        <Box sx={{
            alignItems: "center",
            borderColor: "divider",
            borderTop: 1,
            display: "flex",
            gap: 2,
            justifyContent: "space-between",
            pt: 1,
        }}
        >
            <MediaThumbnail compact media={media} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography>{filename}</Typography>
                <Typography color="text.secondary" variant="body2">
                    {displayDate(entry.startsAt)} – {displayDate(entry.endsAt)}
                </Typography>
            </Box>
            <Box>
                <IconButton aria-label="Move or edit schedule entry" disabled={busy} onClick={handleEdit}>
                    <Edit />
                </IconButton>
                <IconButton aria-label="Remove schedule entry" disabled={busy} onClick={handleDelete}>
                    <Delete />
                </IconButton>
            </Box>
        </Box>
    );
}
