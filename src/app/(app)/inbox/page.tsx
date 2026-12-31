import type { Metadata } from "next";
import { Suspense } from "react";

import { InboxView } from "@/components/mail/inbox-view";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Kotak masuk" };

export default function InboxPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3 p-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-10 w-full max-w-md" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <InboxView />
    </Suspense>
  );
}
