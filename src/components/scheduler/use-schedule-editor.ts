"use client";

import type { ScheduleEntry, SchedulerState } from "./types";
import { useCallback, useMemo, useState } from "react";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);
dayjs.extend(timezone);
const scheduleTimezone = "Europe/London";

type UseScheduleEditorOptions = {
    onError: (message: string) => void;
    onNotice: (message: string) => void;
    refresh: () => Promise<void>;
    state: SchedulerState;
};

type ScheduleEditorState = {
    busy: boolean;
    editingId: string | null;
    editorFieldsValid: boolean;
    editorValid: boolean;
    endsAt: dayjs.Dayjs | null;
    handleCancel: () => void;
    handleDeleteEntry: (entryId: string) => void;
    handleEditEntry: (entry: ScheduleEntry) => void;
    handleSaveSchedule: () => void;
    overlappingFilename: string | undefined;
    selectedMedia: string;
    setEndsAt: (value: dayjs.Dayjs | null) => void;
    setSelectedMedia: (value: string) => void;
    setStartsAt: (value: dayjs.Dayjs | null) => void;
    startsAt: dayjs.Dayjs | null;
};

/**
 * Owns schedule editor values, validation, and schedule actions.
 * @param options - The source schedule and callbacks for refreshing or reporting actions.
 * @returns Editor values, validity, and actions for the schedule view.
 */
export function useScheduleEditor(options: UseScheduleEditorOptions): ScheduleEditorState {
    const { onError, onNotice, refresh, state } = options;
    const [selectedMedia, setSelectedMedia] = useState("");
    const [startsAt, setStartsAt] = useState<dayjs.Dayjs | null>(null);
    const [endsAt, setEndsAt] = useState<dayjs.Dayjs | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const overlappingEntry = useMemo(() => {
        if (startsAt === null || endsAt === null || !startsAt.isValid() || !endsAt.isValid())
            return null;

        return state.schedule.find((entry) => entry.id !== editingId &&
            startsAt.isBefore(dayjs(entry.endsAt)) && dayjs(entry.startsAt).isBefore(endsAt)) ?? null;
    }, [editingId, endsAt, startsAt, state.schedule]);
    const editorFieldsValid = selectedMedia.length > 0 && startsAt !== null && startsAt.isValid() &&
        endsAt !== null && endsAt.isValid() && startsAt.isAfter(dayjs()) &&
        endsAt.isAfter(dayjs()) && startsAt.isBefore(endsAt);

    const clearEditor = useCallback((): void => {
        setEditingId(null);
        setSelectedMedia("");
        setStartsAt(null);
        setEndsAt(null);
    }, []);

    const editEntry = useCallback((entry: ScheduleEntry): void => {
        setEditingId(entry.id);
        setSelectedMedia(entry.mediaId);
        setStartsAt(dayjs(entry.startsAt).tz(scheduleTimezone));
        setEndsAt(dayjs(entry.endsAt).tz(scheduleTimezone));
    }, []);

    const saveSchedule = useCallback(async (): Promise<void> => {
        setBusy(true);
        onError("");
        onNotice("");

        try {
            if (startsAt === null || !startsAt.isValid() || endsAt?.isValid() !== true)
                throw new Error("Choose a valid start and end date and time");

            const url = editingId === null ? "/api/management/schedule" : `/api/management/schedule/${editingId}`;
            const headers = new Headers();

            headers.set("content-type", "application/json");
            const response = await fetch(url, {
                body: JSON.stringify({
                    endsAt: endsAt.toDate().toISOString(),
                    mediaId: selectedMedia,
                    startsAt: startsAt.toDate().toISOString(),
                }),
                headers,
                method: editingId === null ? "POST" : "PUT",
            });
            const result = await response.json() as { error?: string; };

            if (!response.ok)
                throw new Error(result.error ?? "Could not save schedule entry");

            onNotice(editingId === null ? "Schedule entry added." : "Schedule entry moved.");
            clearEditor();
            await refresh();
        } catch (reason) {
            onError(reason instanceof Error ? reason.message : "Could not save schedule entry");
        } finally {
            setBusy(false);
        }
    }, [clearEditor, editingId, endsAt, onError, onNotice, refresh, selectedMedia, startsAt]);

    const removeEntry = useCallback(async (entryId: string): Promise<void> => {
        setBusy(true);
        onError("");
        onNotice("");

        try {
            const response = await fetch(`/api/management/schedule/${entryId}`, { method: "DELETE" });
            const result = response.status === 204 ? {} : await response.json() as { error?: string; };

            if (!response.ok)
                throw new Error(result.error ?? "Delete failed");

            await refresh();
        } catch (reason) {
            onError(reason instanceof Error ? reason.message : "Delete failed");
        } finally {
            setBusy(false);
        }
    }, [onError, onNotice, refresh]);

    const handleSaveSchedule = useCallback((): void => {
        void saveSchedule();
    }, [saveSchedule]);
    const handleDeleteEntry = useCallback((entryId: string): void => {
        void removeEntry(entryId);
    }, [removeEntry]);

    const overlappingFilename = overlappingEntry === null
        ? undefined
        : state.media.find((media) => media.id === overlappingEntry.mediaId)?.filename ?? "another item";

    return {
        busy,
        editingId,
        editorFieldsValid,
        editorValid: editorFieldsValid && overlappingEntry === null,
        endsAt,
        handleCancel: clearEditor,
        handleDeleteEntry,
        handleEditEntry: editEntry,
        handleSaveSchedule,
        overlappingFilename,
        selectedMedia,
        setEndsAt,
        setSelectedMedia,
        setStartsAt,
        startsAt,
    };
}
