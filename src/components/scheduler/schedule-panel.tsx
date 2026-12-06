"use client";

import "dayjs/locale/en-gb";
import { Box, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import type { ChangeEvent, ReactNode } from "react";
import type { MediaItem, ScheduleEntry } from "./types";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import { DateTimePicker } from "@mui/x-date-pickers/DateTimePicker";
import { Edit } from "@mui/icons-material";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { ScheduleRow } from "./schedule-row";
import type dayjs from "dayjs";
import { useCallback } from "react";

type SchedulePanelProps = {
    readonly busy: boolean;
    readonly editingId: string | null;
    readonly endsAt: dayjs.Dayjs | null;
    readonly editorValid: boolean;
    readonly media: readonly MediaItem[];
    readonly handleCancel: () => void;
    readonly handleDelete: (entryId: string) => void;
    readonly handleEdit: (entry: ScheduleEntry) => void;
    readonly handleSave: () => void;
    readonly overlappingFilename: string | undefined;
    readonly schedule: readonly ScheduleEntry[];
    readonly selectedMedia: string;
    readonly setEndsAt: (value: dayjs.Dayjs | null) => void;
    readonly setSelectedMedia: (value: string) => void;
    readonly setStartsAt: (value: dayjs.Dayjs | null) => void;
    readonly startsAt: dayjs.Dayjs | null;
};

/**
 * Renders the editable schedule and its time-range controls.
 * @param props - The schedule and editor state and actions.
 * @returns The schedule section.
 */
export function SchedulePanel(props: SchedulePanelProps): ReactNode {
    const {
        busy, editingId, endsAt, editorValid, handleCancel, handleDelete,
        handleEdit, handleSave, media, overlappingFilename, schedule, selectedMedia, setEndsAt, setSelectedMedia,
        setStartsAt,
        startsAt,
    } = props;
    const mediaById = new Map(media.map((item) => [item.id, item]));
    const hasSchedule = schedule.length > 0;
    const isEditing = editingId !== null;
    const hasOverlap = overlappingFilename !== undefined;
    const handleMediaChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
        setSelectedMedia(event.target.value);
    }, [setSelectedMedia]);

    return (
        <Paper component="section" sx={{ p: 3 }}>
            <Stack spacing={2}>
                <Typography component="h2" variant="h6">Schedule</Typography>
                {hasSchedule
                    ? schedule.map((entry) => (
                        <ScheduleRow
                            busy={busy} entry={entry}
                            filename={mediaById.get(entry.mediaId)?.filename ?? "Missing media"}
                            handleDelete={handleDelete} handleEdit={handleEdit}
                            key={entry.id} media={mediaById.get(entry.mediaId)}
                        />
                    ))
                    : (
                        <Typography color="text.secondary">
                            No scheduled items. The default HTML page is shown when the timeline is empty.
                        </Typography>
                    )}
                <TextField label="Media" onChange={handleMediaChange} select value={selectedMedia}>
                    {media.map((item) => <MenuItem key={item.id} value={item.id}>{item.filename}</MenuItem>)}
                </TextField>
                <LocalizationProvider adapterLocale="en-gb" dateAdapter={AdapterDayjs}>
                    <DateTimePicker
                        ampm={false} disablePast format="DD/MM/YYYY HH:mm" label="Start" onChange={setStartsAt}
                        slotProps={{ textField: { fullWidth: true } }} timezone="Europe/London" value={startsAt}
                    />
                    <DateTimePicker
                        ampm={false} disablePast format="DD/MM/YYYY HH:mm" label="End" onChange={setEndsAt}
                        slotProps={{ textField: { fullWidth: true } }} timezone="Europe/London" value={endsAt}
                    />
                </LocalizationProvider>
                <Box sx={{ display: "flex", gap: 1 }}>
                    <Button
                        disabled={!editorValid || busy} onClick={handleSave}
                        startIcon={isEditing ? <Edit /> : undefined} variant="contained"
                    >
                        {isEditing ? "Save move" : "Add schedule entry"}
                    </Button>
                    {isEditing ? <Button disabled={busy} onClick={handleCancel}>Cancel</Button> : null}
                </Box>
                {hasOverlap
                    ? (
                        <Typography color="error" variant="caption">
                            This time overlaps with {overlappingFilename}’s scheduled time. Choose a different range.
                        </Typography>
                    )
                    : null}
            </Stack>
        </Paper>
    );
}
