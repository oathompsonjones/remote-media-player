import { CurrentDisplay } from "components/current-display";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Current Display | Bishop's Stortford Rugby Football Club" };

/**
 * Renders the media currently selected for the display.
 * @returns The public current-media player.
 */
export default function CurrentPage(): ReactNode {
    return <CurrentDisplay />;
}
