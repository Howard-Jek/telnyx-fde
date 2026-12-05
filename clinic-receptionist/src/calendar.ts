import { StatefulActor } from "@telnyx/edge-runtime";

export class ClinicCalendar extends StatefulActor {
  async visit(): Promise<number> {
    const current = (await this.ctx.storage.get<number>("visits")) ?? 0;
    const next = current + 1;
    await this.ctx.storage.put("visits", next);
    return next;
  }
}
