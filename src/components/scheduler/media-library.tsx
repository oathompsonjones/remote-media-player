"use client";

import { Box, Button, CircularProgress, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import type { ChangeEvent, ReactNode } from "react";
import type { MediaItem, UploadProgress } from "./types";
import { MediaRow } from "./media-row";
import { UploadFile } from "@mui/icons-material";
import { useCallback } from "react";

type MediaLibraryProps = {
    readonly busy: boolean;
    readonly media: readonly MediaItem[];
    readonly handleDelete: (mediaId: string) => void;
    readonly handleUpload: (file: File) => void;
    readonly progress: UploadProgress;
    readonly scheduledMediaIds: ReadonlySet<string>;
};

/**
 * Renders the upload controls, progress, and uploaded media.
 * @param props - The media library state and actions.
 * @returns The media library section.
 */
export function MediaLibrary(props: MediaLibraryProps): ReactNode {
    const { busy, handleDelete, handleUpload, media, progress, scheduledMediaIds } = props;
    const handleFileChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
        const file = event.target.files?.[0];

        if (file !== undefined)
            handleUpload(file);

        event.target.value = "";
    }, [handleUpload]);
    const showProgress = busy && progress.phase.length > 0 || progress.serverProcessing;
    const showProgressValue = progress.hashing || progress.uploading || progress.serverProcessing;
    const hasMedia = media.length > 0;
    const uploadDisabled = busy || progress.serverProcessing;

    return (
        <Paper component="section" sx={{ p: 3 }}>
            <Stack spacing={2}>
                <Typography component="h2" variant="h6">Media library</Typography>
                <Typography color="text.secondary" variant="body2">
                    Supported file types: MP4, JPEG, PNG, and HTML.
                </Typography>
                <Button
                    component="label" disabled={uploadDisabled}
                    startIcon={uploadDisabled ? <CircularProgress size={18} /> : <UploadFile />} variant="contained"
                >
                    <span>Upload media</span>
                    <input
                        accept="video/mp4,.mp4,image/jpeg,.jpg,.jpeg,image/png,.png,text/html,.html"
                        hidden onChange={handleFileChange} type="file"
                    />
                </Button>
                {showProgress
                    ? (
                        <Box aria-live="polite" role="status">
                            {showProgressValue
                                ? <LinearProgress sx={{ mt: 1 }} value={progress.progress} variant="determinate" />
                                : <LinearProgress sx={{ mt: 1 }} />}
                            <Typography color="text.secondary" sx={{ mt: 0.75 }} variant="body2">
                                {progress.phase}{showProgressValue ? ` · ${progress.progress}%` : ""}
                                {progress.uploading && progress.phase === "Uploading video"
                                    ? ". If interrupted, reselect the same file to resume."
                                    : ""}
                            </Typography>
                        </Box>
                    )
                    : null}
                {hasMedia
                    ? (
                        <Box sx={{
                            display: "grid",
                            gap: 2,
                            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                        }}
                        >
                            {media.map((item) => (
                                <MediaRow
                                    busy={busy} handleDelete={handleDelete} isScheduled={scheduledMediaIds.has(item.id)}
                                    key={item.id} media={item}
                                />
                            ))}
                        </Box>
                    )
                    : (
                        <Typography color="text.secondary">
                            No media uploaded.
                        </Typography>
                    )}
            </Stack>
        </Paper>
    );
}
