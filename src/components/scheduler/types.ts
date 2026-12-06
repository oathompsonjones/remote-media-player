export type MediaItem = {
    readonly id: string;
    readonly filename: string;
    readonly mimeType: string;
    readonly size: number;
    readonly type: "html" | "image" | "video";
    readonly uploadedAt: string;
    readonly duration?: number;
};

export type ScheduleEntry = {
    readonly id: string;
    readonly mediaId: string;
    readonly startsAt: string;
    readonly endsAt: string;
};

export type SchedulerState = { readonly media: readonly MediaItem[]; readonly schedule: readonly ScheduleEntry[]; };

export type UploadProgress = {
    hashing: boolean;
    phase: string;
    progress: number;
    serverProcessing: boolean;
    uploading: boolean;
};

/**
 * Formats an instant for display in the visitor's timezone.
 * @param value - The instant to display.
 * @returns A localized date and time.
 */
export function displayDate(value: string): string {
    return new Date(value).toLocaleString("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/London",
    });
}

/**
 * Explains why a media delete action is disabled.
 * @param isScheduled - Whether the media has schedule entries.
 * @param busy - Whether another management action is running.
 * @returns The tooltip text.
 */
export function mediaDeleteTooltip(isScheduled: boolean, busy: boolean): string {
    if (isScheduled)
        return "This media is scheduled. Remove its schedule entry before deleting it.";

    if (busy)
        return "Wait for the current action to finish before deleting this media.";

    return "Delete this media.";
}
