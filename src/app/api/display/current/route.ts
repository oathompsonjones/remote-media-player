import { NextResponse } from "next/server";
import { getCurrentDisplayMedia } from "lib/scheduler";

export const dynamic = "force-dynamic";

/**
 * Resolves the schedule using the server clock and returns its current media.
 * @returns The current display media metadata response.
 */
export async function GET(): Promise<NextResponse> {
    const headers = new Headers();

    headers.set("cache-control", "no-store");

    return NextResponse.json(await getCurrentDisplayMedia(), { headers });
}
