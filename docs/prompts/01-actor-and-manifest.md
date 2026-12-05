Work only inside the `clinic-receptionist/` folder. Make exactly these changes and nothing else.

1. Rename `src/counter.ts` to `src/calendar.ts`. In it, rename the class `Counter` to `ClinicCalendar`. Replace its methods with one public method:
   `async visit(): Promise<number>`. It reads the number stored under the key `"visits"` in `this.ctx.storage` (default 0), adds 1, stores it, and returns the new number.

2. In `telnyx.toml`, change the `[[actors]]` block to `binding = "CALENDAR"` and `type = "ClinicCalendar"`. Directly after that block add:

   ```toml
   [storage.kv.CLINIC_KV]
   id = "f85e2582-885b-4988-bc89-495c27689308"
   ```

   Leave `name`, `main`, `compatibility_date` and the `[edge_compute]` block unchanged.

3. In `src/index.ts`, change the re-export to `export { ClinicCalendar } from "./calendar";`. Change the handler body to call `env.CALENDAR.idFromName("sunrise").visit()` and return `Response.json({ visits })`.

Do not run any shell commands except the file rename. Do not touch any other file.
