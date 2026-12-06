"use client";

import { LoginForm } from "components/login-form";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { useRouter } from "next/navigation";

/**
 * Renders the matchday manager login page.
 * @returns The login page UI.
 */
export default function LoginPage(): ReactNode {
    const router = useRouter();

    /**
     * Redirects to the manager after successful authentication.
     */
    const handleAuthenticated = useCallback((): void => {
        router.replace("/");
    }, [router]);

    return <LoginForm onAuthenticated={handleAuthenticated} />;
}
