"use client";

import { Alert, Box, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MediaLibrary } from "./scheduler/media-library";
import type { ReactNode } from "react";
import { SchedulePanel } from "./scheduler/schedule-panel";
import type { SchedulerState } from "./scheduler/types";
import { useMediaUpload } from "./scheduler/use-media-upload";
import { useScheduleEditor } from "./scheduler/use-schedule-editor";

/**
 * Shows the uploaded media library and editable schedule.
 * @returns The scheduler management interface.
 */
export function SchedulerManager(): ReactNode {
    const [state, setState] = useState<SchedulerState>({ media: [], schedule: [] });
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [deletingMedia, setDeletingMedia] = useState(false);

    const refresh = useCallback(async (): Promise<void> => {
        const response = await fetch("/api/management/media", { cache: "no-store" });

        if (!response.ok)
            throw new Error("Could not load the media library");

        setState(await response.json() as SchedulerState);
    }, []);

    const reportError = useCallback((message: string): void => setError(message), []);
    const reportNotice = useCallback((message: string): void => setNotice(message), []);

    useEffect(() => {
        refresh().catch((reason: unknown) => reportError(reason instanceof Error ? reason.message : String(reason)));
    }, [refresh, reportError]);

    const mediaUpload = useMediaUpload({ onError: reportError, refresh });
    const scheduleEditor = useScheduleEditor({
        onError: reportError,
        onNotice: reportNotice,
        refresh,
        state,
    });
    const busy = mediaUpload.busy || scheduleEditor.busy || deletingMedia;
    const scheduledMediaIds = useMemo(() => new Set(state.schedule.map((entry) => entry.mediaId)), [state.schedule]);

    const deleteMedia = useCallback(async (mediaId: string): Promise<void> => {
        setDeletingMedia(true);
        reportError("");
        reportNotice("");

        try {
            const response = await fetch(`/api/management/media/${mediaId}`, { method: "DELETE" });
            const result = response.status === 204 ? {} : await response.json() as { error?: string; };

            if (!response.ok)
                throw new Error(result.error ?? "Delete failed");

            await refresh();
        } catch (reason) {
            reportError(reason instanceof Error ? reason.message : "Delete failed");
        } finally {
            setDeletingMedia(false);
        }
    }, [refresh, reportError, reportNotice]);

    const handleDeleteMedia = useCallback((mediaId: string): void => {
        void deleteMedia(mediaId);
    }, [deleteMedia]);
    const handleUploadMedia = mediaUpload.upload;
    const handleCancelSchedule = scheduleEditor.handleCancel;
    const handleDeleteSchedule = scheduleEditor.handleDeleteEntry;
    const handleEditSchedule = scheduleEditor.handleEditEntry;
    const { handleSaveSchedule } = scheduleEditor;

    const closeError = useCallback((): void => setError(""), []);
    const closeNotice = useCallback((): void => setNotice(""), []);

    return (
        <Stack component="main" spacing={3} sx={{ maxWidth: 1100, mx: "auto", p: { md: 4, xs: 2 } }}>
            <Stack spacing={1.5} sx={{ mb: 2 }}>
                <Box>
                    <Typography sx={{ fontWeight: 700 }} variant="overline">Clubhouse display</Typography>
                    <Typography
                        component="h1" sx={{
                            fontSize: { md: "4.75rem", xs: "2.75rem" },
                            lineHeight: 0.94,
                            mt: 1,
                        }} variant="h1"
                    >
                        Display Manager
                    </Typography>
                    <Typography sx={{ fontSize: "1.2rem", mt: 1 }}>
                        Manage the content shown on the clubhouse displays.
                    </Typography>
                </Box>
            </Stack>
            {error.length > 0 ? <Alert onClose={closeError} severity="error">{error}</Alert> : null}
            {notice.length > 0 ? <Alert onClose={closeNotice} severity="success">{notice}</Alert> : null}
            <MediaLibrary
                busy={busy} handleDelete={handleDeleteMedia} handleUpload={handleUploadMedia}
                media={state.media} progress={mediaUpload.progress} scheduledMediaIds={scheduledMediaIds}
            />
            <SchedulePanel
                busy={busy} editingId={scheduleEditor.editingId}
                editorValid={scheduleEditor.editorValid} endsAt={scheduleEditor.endsAt}
                handleCancel={handleCancelSchedule} handleDelete={handleDeleteSchedule}
                handleEdit={handleEditSchedule} handleSave={handleSaveSchedule} media={state.media}
                overlappingFilename={scheduleEditor.overlappingFilename} schedule={state.schedule}
                selectedMedia={scheduleEditor.selectedMedia} setEndsAt={scheduleEditor.setEndsAt}
                setSelectedMedia={scheduleEditor.setSelectedMedia} setStartsAt={scheduleEditor.setStartsAt}
                startsAt={scheduleEditor.startsAt}
            />
        </Stack>
    );
}
