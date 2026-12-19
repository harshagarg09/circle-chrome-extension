import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import type { WaitlistRequest } from "@circle/shared";
import { waitlist } from "./db/schema";

/** Storage behind the waitlist. Swappable so tests and local dev need no database. */
export interface WaitlistStore {
  /** Adds the email. Returns false if it was already on the list. */
  add(entry: WaitlistRequest): Promise<boolean>;
}

export class MemoryWaitlistStore implements WaitlistStore {
  readonly entries = new Map<string, WaitlistRequest>();
  async add(entry: WaitlistRequest): Promise<boolean> {
    if (this.entries.has(entry.email)) return false;
    this.entries.set(entry.email, entry);
    return true;
  }
}

export class PostgresWaitlistStore implements WaitlistStore {
  private readonly db;
  constructor(databaseUrl: string) {
    this.db = drizzle(neon(databaseUrl));
  }
  async add(entry: WaitlistRequest): Promise<boolean> {
    const rows = await this.db
      .insert(waitlist)
      .values({ email: entry.email, role: entry.role, source: entry.source })
      .onConflictDoNothing({ target: waitlist.email })
      .returning({ id: waitlist.id });
    return rows.length > 0;
  }
}
