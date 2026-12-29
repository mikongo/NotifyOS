import Link from "next/link";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { formatDate, titleCase } from "@/lib/format";
import { addDays, isoDay, weekStart } from "../_data/week";

type Item = { id: string; title: string; channel: string | null; status: string; publishDate: string | null };
const name = (date: Date) => date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });
const long = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function WeekBoard({ items, week }: { items: Item[]; week: string | undefined }) {
  const start = weekStart(week);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const link = "rounded-md border bg-card p-1.5";
  return (
    <section aria-label="Week" className="mb-6">
      <div className="mb-3 flex items-center gap-2">
        <Link className={link} aria-label="Previous week" href={`/marketing/content?week=${isoDay(addDays(start, -7))}`}><ChevronLeft className="size-4" /></Link>
        <Link className={link} aria-label="Next week" href={`/marketing/content?week=${isoDay(addDays(start, 7))}`}><ChevronRight className="size-4" /></Link>
        <h2 className="font-semibold sm:text-lg">{long(days[0])} to {long(days[6])}</h2>
      </div>
      <ol className="grid overflow-hidden rounded-xl border bg-card md:grid-cols-7">
        {days.map((day) => {
          const due = items.filter((item) => item.publishDate && formatDate(item.publishDate) === isoDay(day));
          return (
            <li key={isoDay(day)} className="border-b px-3 py-2 md:p-3 last:border-b-0 max-md:flex max-md:gap-3 md:min-h-64 md:border-r md:border-b-0 md:last:border-r-0">
              <h3 className="text-sm md:mb-2 font-semibold max-md:w-14 max-md:shrink-0">{name(day)}</h3>
              {due.length === 0 && <p className="text-xs text-muted-foreground">Nothing planned</p>}
              <ul className="min-w-0 space-y-2 empty:hidden max-md:flex-1">
                {due.map((item) => (
                  <li key={item.id} className="rounded-lg border p-2 text-xs">
                    <span className="text-muted-foreground">{item.channel}</span>
                    <span className="block text-sm break-words">{item.title}</span>
                    <span className="mt-1 inline-block rounded-md bg-muted px-2 py-0.5 font-semibold">{titleCase(item.status)}</span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
