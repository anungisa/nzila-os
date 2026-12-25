"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/** Replaces the root layout when that layout itself fails, so it has no catalog, no style sheet and no way to know the language: it says the same thing in both. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  const box = { maxWidth: "32rem", margin: "15vh auto", padding: "0 1rem", fontFamily: "system-ui, sans-serif", lineHeight: 1.5, color: "#111827" } as const;
  const button = { font: "inherit", padding: "0.5rem 1rem", border: "1px solid #111827", borderRadius: "0.375rem", background: "#ffffff", color: "#111827", cursor: "pointer" } as const;
  return (
    <html lang="en-CA" data-scroll-behavior="smooth">
      <head>
        <title>Union Eyes: error / erreur</title>
      </head>
      <body style={{ margin: 0, background: "#ffffff" }}>
        <main id="main-content" tabIndex={-1} style={box}>
          <h1>The page could not be shown</h1>
          <p>Something failed while loading Union Eyes. Try again; if it keeps failing, contact your union.</p>
          {error.digest && <p>Error code: {error.digest}</p>}
          <section lang="fr-CA">
            <h2>La page n’a pas pu s’afficher</h2>
            <p>Une erreur est survenue pendant le chargement d’Union Eyes. Réessayez; si le problème persiste, communiquez avec votre syndicat.</p>
            {error.digest && <p>Code d’erreur : {error.digest}</p>}
          </section>
          <button type="button" onClick={() => reset()} style={button}>
            Try again / <span lang="fr-CA">Réessayer</span>
          </button>
        </main>
      </body>
    </html>
  );
}
