import "styles/global.css";
import "styles/background.css";
import type { Metadata, Viewport } from "next";
import { AppShell } from "components/app-shell";
import { Footer } from "components/footer";
import { Header } from "components/header";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import logo from "assets/images/logo.png";

// eslint-disable-next-line new-cap
const inter = Inter({ subsets: ["latin"] });

const structuredData = JSON.stringify({
    // eslint-disable-next-line @typescript-eslint/naming-convention
    "@context": "https://schema.org",
    // eslint-disable-next-line @typescript-eslint/naming-convention
    "@type": "SoftwareApplication",
    applicationCategory: "MultimediaApplication",
    author: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        "@id": "https://oathompsonjones.co.uk/#person",
    },
    name: "Matchday Display",
    operatingSystem: "Web",
    url: "https://bsrfc-video.oathompsonjones.co.uk",
}).replace(/</gu, "\\u003c");

export const metadata: Metadata = {
    description: "Manage the current display media for Bishop's Stortford Rugby Football Club.",
    icons: {
        apple: logo.src,
        icon: logo.src,
        shortcut: logo.src,
    },
    keywords: [],
    title: "Display Manager | Bishop's Stortford Rugby Football Club",
};

export const viewport: Viewport = {
    initialScale: 1,
    themeColor: "#003ca5",
    width: "device-width",
};

/**
 * Provides the document shell and passes the website shell to the path-aware layout component.
 * @param props - The application layout props.
 * @param props.children - The current route content.
 * @returns The HTML document.
 */
export default function RootLayout({ children }: { readonly children: ReactNode; }): ReactNode {
    return (
        <html lang="en">
            <body>
                <AppShell
                    fontClassName={inter.className}
                    footer={<Footer />}
                    header={<Header />}
                    structuredData={(
                        <script
                            // eslint-disable-next-line react/no-danger
                            dangerouslySetInnerHTML={{
                                // eslint-disable-next-line @typescript-eslint/naming-convention
                                __html: structuredData,
                            }}
                            type="application/ld+json"
                        />
                    )}
                >
                    {children}
                </AppShell>
            </body>
        </html>
    );
}
