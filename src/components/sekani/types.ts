export type AreaStatus = "on-track" | "watch" | "behind" | "unknown";
export type Area = { key: string; label: string; status: AreaStatus; detail: string; href: string };
export type Person = { id: string; name: string; overdue: number; oldestDays: number; dueToday: number; doneThisWeek: number; messagedToday: boolean };
export type AddressAs = "SIR" | "MISS" | "NAME";
export type Monitor = { enabled: boolean; startOfDay: string; dueSoon: string; endOfDay: string; next: { label: string; day: string; time: string } | null; lastRunAt: string | null; canManage: boolean };
export type Pulse = { at: string; addressAs: AddressAs | null; ready: boolean; areas: Area[]; onTrack: number; judged: number; people: Person[] | null; briefing: string; monitor: Monitor };
export type SekaniMessage = { id: string; kind: string; title: string; body: string; readAt: string | null; createdAt: string };
