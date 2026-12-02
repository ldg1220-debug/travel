"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider } from "next-auth/react";
import { VisitorPing } from "@/components/VisitorPing";
import { PlanCopyLoginReturn } from "@/components/PlanCopyLoginReturn";
import { SiteVisitPing } from "@/components/SiteVisitPing";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        <VisitorPing />
        <SiteVisitPing />
        <PlanCopyLoginReturn />
        {children}
      </QueryClientProvider>
    </SessionProvider>
  );
}
