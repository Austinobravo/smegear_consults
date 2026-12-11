"use client";

import { RotateCcw } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

/** Route error boundary. Shows no internal details; the digest lets support find the server log. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="flex flex-1 items-center justify-center px-4 py-24">
      <div role="alert" className="flex max-w-md flex-col items-center gap-4 text-center">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Something went wrong</h1>
        <p className="text-slate-600">
          We could not load this page. Please try again. If the problem continues, contact us.
        </p>
        {error.digest ? <p className="font-mono text-xs text-slate-500">Reference: {error.digest}</p> : null}
        <div className="mt-2 flex flex-col gap-3 sm:flex-row">
          <Button onClick={reset}>
            <RotateCcw aria-hidden="true" />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
