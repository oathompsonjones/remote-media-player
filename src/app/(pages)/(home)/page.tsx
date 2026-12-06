import type { ReactNode } from "react";
import { SchedulerManager } from "components/scheduler-manager";
import { hasMatchdaySession } from "lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Renders the matchday manager at the root route.
 * @returns The matchday manager page.
 */
export default async function Home(): Promise<ReactNode> {
    if (!await hasMatchdaySession())
        redirect("/login");

    return <SchedulerManager />;
}
