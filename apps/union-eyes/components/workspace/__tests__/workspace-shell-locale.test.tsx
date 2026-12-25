/**
 * @vitest-environment jsdom
 */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { WorkspaceShell } from "../workspace-shell";

// The real catalogs: a message the hub asks for and no catalog has throws.
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => 'fr'));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/hooks/use-workspace-telemetry", () => ({
  useWorkspaceTelemetry: () => ({ emit: vi.fn() }),
}));

vi.mock("@/contexts/pilot-mode-context", () => ({
  usePilotMode: () => ({ isPilotMode: false, isLoading: false }),
}));

afterEach(() => {
  cleanup();
});

describe("WorkspaceShell locale", () => {
  it("uses catalog strings for tab names and availability, not English-only literals", () => {
    render(<WorkspaceShell role="governance" />);

    expect(screen.getByRole("heading", { name: "Espace de travail" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Aperçu/i })).toHaveTextContent("Dans le rôle");
    expect(screen.getByRole("tab", { name: /Finances/i })).toHaveTextContent("Ébauche");
    expect(screen.queryByRole("tab", { name: /^Overview/ })).not.toBeInTheDocument();
  });

  it("asks its question and names its links in French, with no panel of figures it does not read", () => {
    render(<WorkspaceShell role="governance" />);

    const panel = screen.getByTestId("workspace-panel-overview");
    expect(panel).toHaveTextContent("Comment se porte le syndicat aujourd’hui?");
    expect(panel).toHaveTextContent("Travail approfondi");
    expect(panel).not.toHaveTextContent(/État actuel|Actions requises|ne lit pas/);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Gouvernance")]));
    expect(document.body.textContent).not.toMatch(/How healthy|Awaiting|Open cases|Unavailable|Current State/);
  });
});
