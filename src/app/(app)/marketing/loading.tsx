import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="grid gap-[14px] sm:grid-cols-2 lg:grid-cols-4">
      {[1, 2, 3, 4].map((card) => <Skeleton key={card} className="h-32 rounded-[18px] motion-reduce:animate-none" />)}
    </div>
  );
}
