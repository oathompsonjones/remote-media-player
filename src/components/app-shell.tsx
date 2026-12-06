"use client";

import { AppThemeProvider } from "contexts/theme-context";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

type AppShellProps = {
    readonly children: ReactNode;
    readonly fontClassName: string;
    readonly footer: ReactNode;
    readonly header: ReactNode;
    readonly structuredData: ReactNode;
};

/**
 * Omits the site shell for the current-display player while retaining it for all other routes.
 * @param props - The page content and website-shell elements.
 * @returns The route content with its appropriate shell.
 */
export function AppShell(props: AppShellProps): ReactNode {
    const { children, fontClassName, footer, header, structuredData } = props;
    const pathname = usePathname();

    if (pathname === "/current")
        return children;

    return (
        <AppThemeProvider>
            <div className={`${fontClassName} site-layout`}>
                {structuredData}
                <noscript>You need to enable JavaScript to run this app.</noscript>
                {header}
                <main>{children}</main>
                {footer}
            </div>
        </AppThemeProvider>
    );
}
