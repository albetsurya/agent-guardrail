import { GuardrailError, ValidationError } from '../errors.js';
import { type Decision, DecisionSchema, type DecisionView } from '../models.js';
import type { StorageEngine } from '../storage.js';

export interface RecordDecisionInput {
  title: string;
  context: string;
  alternatives?: string[];
  rationale: string;
  consequences?: string[];
  author?: string;
  supersedesId?: string;
}

export interface GetDecisionsOptions {
  query?: string;
  limit?: number;
  includeSuperseded?: boolean;
}

export class DecisionService {
  constructor(private readonly storage: StorageEngine) {}

  private buildViews(decisions: Decision[]): DecisionView[] {
    const supersededBy = new Map<string, string>();
    for (const decision of decisions) {
      if (decision.supersedes_id) {
        supersededBy.set(decision.supersedes_id, decision.id);
      }
    }
    return decisions
      .map((decision) => {
        const replacement = supersededBy.get(decision.id) ?? null;
        return {
          ...decision,
          status: replacement ? ('superseded' as const) : ('accepted' as const),
          superseded_by: replacement,
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async recordDecision(input: RecordDecisionInput): Promise<DecisionView> {
    return this.storage.withWriteLock(async () => {
      const existing = await this.storage.listCollection('decisions', DecisionSchema);
      if (input.supersedesId) {
        const targetExists = existing.some((item) => item.id === input.supersedesId);
        if (!targetExists) {
          throw new ValidationError(`Decision to supersede does not exist: ${input.supersedesId}`);
        }
        const alreadySupersededBy = existing.find((item) => item.supersedes_id === input.supersedesId);
        if (alreadySupersededBy) {
          throw new GuardrailError(
            `Decision ${input.supersedesId} is already superseded by ${alreadySupersededBy.id}.`,
            'INVALID_STATE',
          );
        }
      }

      const decision = DecisionSchema.parse({
        title: input.title,
        context: input.context,
        alternatives: input.alternatives ?? [],
        rationale: input.rationale,
        consequences: input.consequences ?? [],
        author: input.author ?? 'human',
        supersedes_id: input.supersedesId ?? null,
      });

      // Decisions are strictly append-only: prior decision files are never mutated.
      await this.storage.writeJson(this.storage.collectionPath('decisions', decision.id), decision);
      return { ...decision, status: 'accepted', superseded_by: null };
    });
  }

  async getDecisions(options: GetDecisionsOptions = {}): Promise<DecisionView[]> {
    const decisions = await this.storage.listCollection('decisions', DecisionSchema);
    let views = this.buildViews(decisions);

    if (options.includeSuperseded === false) {
      views = views.filter((item) => item.status === 'accepted');
    }

    const q = options.query?.trim().toLowerCase();
    if (q) {
      views = views.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.context.toLowerCase().includes(q) ||
          item.rationale.toLowerCase().includes(q),
      );
    }

    if (options.limit !== undefined && options.limit >= 0) {
      views = views.slice(0, options.limit);
    }

    return views;
  }
}
