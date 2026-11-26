import { type Handoff, HandoffSchema } from '../models.js';
import type { StorageEngine } from '../storage.js';

export interface CreateHandoffInput {
  summary: string;
  nextAction: string;
  completed?: string[];
  blockers?: string[];
  filesChanged?: string[];
  checks?: string[];
}

export class SessionService {
  constructor(private readonly storage: StorageEngine) {}

  async createHandoff(input: CreateHandoffInput): Promise<Handoff> {
    return this.storage.withWriteLock(async () => {
      const handoff = HandoffSchema.parse({
        summary: input.summary,
        next_action: input.nextAction,
        completed: input.completed ?? [],
        blockers: input.blockers ?? [],
        files_changed: input.filesChanged ?? [],
        checks: input.checks ?? [],
      });
      await this.storage.writeJson(this.storage.collectionPath('sessions', handoff.id), handoff);
      return handoff;
    });
  }

  async getHandoff(sessionId: string): Promise<Handoff> {
    return this.storage.readJson(this.storage.collectionPath('sessions', sessionId), HandoffSchema);
  }

  async listHandoffs(limit?: number): Promise<Handoff[]> {
    const records = await this.storage.listCollection('sessions', HandoffSchema);
    const sorted = records.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return limit !== undefined && limit >= 0 ? sorted.slice(0, limit) : sorted;
  }

  async latestHandoff(): Promise<Handoff | null> {
    const records = await this.listHandoffs(1);
    return records[0] ?? null;
  }
}
