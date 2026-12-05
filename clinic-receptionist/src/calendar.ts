import { StatefulActor } from "@telnyx/edge-runtime";

const SG_OFFSET_MS = 8 * 60 * 60 * 1000;

type Booking = { phone: string; name: string; bookedAt: string };

export type FindSlotsResult = string[];
export type BookResult =
  | { ok: true; slotId: string; movedFrom?: string }
  | { ok: false; reason: "invalid_slot" | "taken" | "name_needed" };
export type CancelResult =
  | { ok: true; slotId: string }
  | { ok: false; reason: "no_booking" };
export type GetBookingResult = { slotId: string; name: string } | null;
export type RequestCallbackResult =
  | { ok: true; key: string }
  | { ok: false; reason: "invalid_phone" };

function sgNowParts(): { y: number; m: number; d: number; hh: number; mm: number } {
  const d = new Date(Date.now() + SG_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

function dateOrdinal(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function dayOfWeek(y: number, m: number, d: number): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function parseDateString(date: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() !== m - 1 ||
    utc.getUTCDate() !== d
  ) {
    return null;
  }
  return { y, m, d };
}

function formatSlotId(y: number, m: number, d: number, hh: number, mm: number): string {
  const pad = (n: number, w: number): string => String(n).padStart(w, "0");
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}T${pad(hh, 2)}:${pad(mm, 2)}+08:00`;
}

function parseSlotId(
  slotId: string,
): { y: number; m: number; d: number; hh: number; mm: number; utcMs: number; dow: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})\+08:00$/.exec(slotId);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const hh = Number(match[4]);
  const mm = Number(match[5]);
  const utc = new Date(Date.UTC(y, m - 1, d, hh - 8, mm));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() !== m - 1 ||
    utc.getUTCDate() !== d ||
    utc.getUTCHours() !== (hh - 8 + 24) % 24 ||
    utc.getUTCMinutes() !== mm
  ) {
    return null;
  }
  const utcMs = Date.UTC(y, m - 1, d, hh - 8, mm);
  return { y, m, d, hh, mm, utcMs, dow: dayOfWeek(y, m, d) };
}

function slotMinutesForDay(dow: number): number[] {
  if (dow === 0) return [];
  const slots: number[] = [];
  if (dow === 6) {
    for (let t = 9 * 60; t <= 12 * 60 + 30; t += 30) slots.push(t);
    return slots;
  }
  for (let t = 9 * 60; t <= 12 * 60 + 30; t += 30) slots.push(t);
  for (let t = 14 * 60; t <= 17 * 60 + 30; t += 30) slots.push(t);
  return slots;
}

function inWindow(ord: number, todayOrd: number): boolean {
  return ord >= todayOrd && ord <= todayOrd + 7;
}

export class ClinicCalendar extends StatefulActor {
  async visit(): Promise<number> {
    const current = (await this.ctx.storage.get<number>("visits")) ?? 0;
    const next = current + 1;
    await this.ctx.storage.put("visits", next);
    return next;
  }

  async findSlots(date: string): Promise<FindSlotsResult> {
    const parsed = parseDateString(date);
    if (!parsed) return [];
    const today = sgNowParts();
    const todayOrd = dateOrdinal(today.y, today.m, today.d);
    const ord = dateOrdinal(parsed.y, parsed.m, parsed.d);
    if (!inWindow(ord, todayOrd)) return [];
    const dow = dayOfWeek(parsed.y, parsed.m, parsed.d);
    if (dow === 0) return [];
    const now = Date.now();
    const free: string[] = [];
    for (const mins of slotMinutesForDay(dow)) {
      const hh = Math.floor(mins / 60);
      const mm = mins % 60;
      const slotUtc = Date.UTC(parsed.y, parsed.m - 1, parsed.d, hh - 8, mm);
      if (slotUtc <= now) continue;
      const slotId = formatSlotId(parsed.y, parsed.m, parsed.d, hh, mm);
      const taken = await this.ctx.storage.get(`booking/${slotId}`);
      if (!taken) {
        free.push(slotId);
        if (free.length === 3) break;
      }
    }
    return free;
  }

  async book(phone: string, name: string, slotId: string): Promise<BookResult> {
    const phoneDigits = phone.replace(/\D/g, "");
    if (!phoneDigits) return { ok: false, reason: "invalid_slot" };
    const parsedSlot = parseSlotId(slotId);
    if (!parsedSlot) return { ok: false, reason: "invalid_slot" };
    const slotMins = parsedSlot.hh * 60 + parsedSlot.mm;
    if (!slotMinutesForDay(parsedSlot.dow).includes(slotMins)) {
      return { ok: false, reason: "invalid_slot" };
    }
    const today = sgNowParts();
    const todayOrd = dateOrdinal(today.y, today.m, today.d);
    const ord = dateOrdinal(parsedSlot.y, parsedSlot.m, parsedSlot.d);
    if (!inWindow(ord, todayOrd)) return { ok: false, reason: "invalid_slot" };
    if (parsedSlot.utcMs <= Date.now()) return { ok: false, reason: "invalid_slot" };

    const currentSlotId = await this.ctx.storage.get<string>(`caller/${phoneDigits}`);
    if (currentSlotId === slotId) {
      return { ok: true, slotId };
    }
    const existing = await this.ctx.storage.get<Booking>(`booking/${slotId}`);
    if (existing) return { ok: false, reason: "taken" };

    let finalName = name.trim();
    if (!finalName && currentSlotId) {
      const oldBooking = await this.ctx.storage.get<Booking>(`booking/${currentSlotId}`);
      if (oldBooking?.name) finalName = oldBooking.name;
    }
    if (!finalName) return { ok: false, reason: "name_needed" };

    let movedFrom: string | undefined;
    if (currentSlotId) {
      const oldParsed = parseSlotId(currentSlotId);
      if (oldParsed && oldParsed.utcMs > Date.now()) {
        await this.ctx.storage.delete(`booking/${currentSlotId}`);
        movedFrom = currentSlotId;
      }
    }

    const booking: Booking = {
      phone: phoneDigits,
      name: finalName,
      bookedAt: new Date().toISOString(),
    };
    await this.ctx.storage.put(`booking/${slotId}`, booking);
    await this.ctx.storage.put(`caller/${phoneDigits}`, slotId);

    return movedFrom ? { ok: true, slotId, movedFrom } : { ok: true, slotId };
  }

  async cancel(phone: string): Promise<CancelResult> {
    const phoneDigits = phone.replace(/\D/g, "");
    if (!phoneDigits) return { ok: false, reason: "no_booking" };
    const currentSlotId = await this.ctx.storage.get<string>(`caller/${phoneDigits}`);
    if (!currentSlotId) return { ok: false, reason: "no_booking" };
    const parsed = parseSlotId(currentSlotId);
    if (!parsed || parsed.utcMs <= Date.now()) return { ok: false, reason: "no_booking" };
    await this.ctx.storage.delete(`booking/${currentSlotId}`);
    await this.ctx.storage.delete(`caller/${phoneDigits}`);
    return { ok: true, slotId: currentSlotId };
  }

  async getBooking(phone: string): Promise<GetBookingResult> {
    const phoneDigits = phone.replace(/\D/g, "");
    if (!phoneDigits) return null;
    const currentSlotId = await this.ctx.storage.get<string>(`caller/${phoneDigits}`);
    if (!currentSlotId) return null;
    const parsed = parseSlotId(currentSlotId);
    if (!parsed || parsed.utcMs <= Date.now()) return null;
    const booking = await this.ctx.storage.get<Booking>(`booking/${currentSlotId}`);
    if (!booking) return null;
    return { slotId: currentSlotId, name: booking.name };
  }

  async requestCallback(phone: string, reason: string): Promise<RequestCallbackResult> {
    const phoneDigits = phone.replace(/\D/g, "");
    if (!phoneDigits) return { ok: false, reason: "invalid_phone" };
    const trimmed = reason.trim().slice(0, 200);
    const key = `callback/${Date.now()}-${phoneDigits}`;
    await this.ctx.storage.put(key, {
      phone: phoneDigits,
      reason: trimmed,
      createdAt: new Date().toISOString(),
    });
    return { ok: true, key };
  }
}
