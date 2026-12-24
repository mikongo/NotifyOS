"use client";

import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";

export default function MarketingError({ reset }: { reset: () => void }) {
  return (
    <div className="space-y-3">
      <Alert>This page could not be loaded. Nothing was changed.</Alert>
      <Button variant="outline" onClick={reset}>Try again</Button>
    </div>
  );
}
