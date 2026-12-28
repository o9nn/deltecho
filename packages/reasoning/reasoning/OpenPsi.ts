/**
 * OpenPsi - Motivational and Emotional System
 *
 * Demands are what the system needs. Each drifts away from its goal over time,
 * and the further it is, the more urgent. Psi rules say what can be done in
 * which situation, and which demand that serves. Every step picks the rule that
 * matters most right now. Emotion colours that choice, and is in turn coloured
 * by whether the action helped.
 */

import { AtomSpace } from '../atomspace/AtomSpace.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('OpenPsi');

export interface Goal {
  id: string;
  name: string;
  priority: number;
  satisfaction: number;
  atomId?: string;
}

export interface Demand {
  id: string;
  name: string;
  /** Level at which the demand is satisfied, from 0 to 1 */
  goalValue: number;
  /** Present level, from 0 to 1 */
  currentValue: number;
  /** How pressing the demand is, from 0 to 1. Kept up to date by OpenPsi. */
  urgency: number;
  /** How much the present level falls with every step */
  decayRate?: number;
}

/** A point in the space of pleasure, arousal and dominance */
export interface Emotion {
  /** From -1 (bad) to 1 (good) */
  valence: number;
  /** From 0 (calm) to 1 (excited) */
  arousal: number;
  /** From 0 (overwhelmed) to 1 (in control) */
  dominance: number;
}

export interface PsiRule {
  id: string;
  /** Whether the rule applies in the present situation */
  context: () => boolean;
  action: () => unknown;
  /** Id of the demand that the action serves */
  goal: string;
  /** How well the action works, from 0 to 1 */
  weight: number;
  /** Let emotion change the weight */
  emotionalModulation?: boolean;
}

export interface PsiEvent {
  type: 'reward' | 'punishment';
  /** From 0 to 1 */
  magnitude: number;
}

const DEFAULT_DEMANDS: ReadonlyArray<Omit<Demand, 'urgency'>> = [
  { id: 'certainty', name: 'Certainty', goalValue: 0.8, currentValue: 0.5, decayRate: 0.01 },
  { id: 'competence', name: 'Competence', goalValue: 0.8, currentValue: 0.5, decayRate: 0.01 },
  { id: 'affiliation', name: 'Affiliation', goalValue: 0.8, currentValue: 0.5, decayRate: 0.01 },
  { id: 'energy', name: 'Energy', goalValue: 1, currentValue: 1, decayRate: 0.02 },
];

const NEUTRAL: Readonly<Emotion> = { valence: 0, arousal: 0.3, dominance: 0.5 };

/** Share of an emotion that wears off with every step */
const EMOTION_DECAY = 0.05;

/** A demand that is not known still makes its rules worth something */
const UNKNOWN_URGENCY = 0.5;

/**
 * OpenPsi - Motivational system at the kernel level
 */
export class OpenPsi {
  private atomSpace: AtomSpace;
  private goals: Map<string, Goal> = new Map();
  private demands: Map<string, Demand> = new Map();
  private rules: Map<string, PsiRule> = new Map();
  private emotion: Emotion = { ...NEUTRAL };
  private nextGoalId = 1;

  constructor(atomSpace: AtomSpace) {
    this.atomSpace = atomSpace;
    for (const demand of DEFAULT_DEMANDS) {
      this.addDemand({ ...demand, urgency: 0 });
    }
  }

  // ─── Demands ────────────────────────────────────────────────

  /**
   * Add a demand, or replace the one with the same id
   */
  addDemand(demand: Demand): void {
    this.demands.set(demand.id, { ...demand });
    this.demands.get(demand.id)!.urgency = this.calculateUrgency(demand.id);
  }

  updateDemand(id: string, changes: Partial<Omit<Demand, 'id'>>): boolean {
    const demand = this.demands.get(id);
    if (!demand) return false;
    Object.assign(demand, changes);
    demand.currentValue = clamp(demand.currentValue, 0, 1);
    demand.urgency = this.calculateUrgency(id);
    return true;
  }

  getDemand(id: string): Demand | undefined {
    const demand = this.demands.get(id);
    return demand && { ...demand };
  }

  getDemands(): Demand[] {
    return [...this.demands.values()].map((demand) => ({ ...demand }));
  }

  /**
   * How far a demand is from being satisfied, as a share of its goal
   */
  calculateUrgency(id: string): number {
    const demand = this.demands.get(id);
    if (!demand || demand.goalValue <= 0) return 0;
    return clamp((demand.goalValue - demand.currentValue) / demand.goalValue, 0, 1);
  }

  /**
   * Demands with the most urgent first
   */
  getPrioritizedDemands(): Demand[] {
    return this.getDemands().sort((a, b) => b.urgency - a.urgency);
  }

  // ─── Rules ──────────────────────────────────────────────────

  addRule(rule: PsiRule): void {
    this.rules.set(rule.id, rule);
  }

  removeRule(id: string): boolean {
    return this.rules.delete(id);
  }

  getRules(): PsiRule[] {
    return [...this.rules.values()];
  }

  /**
   * A rule's weight as the present emotion sees it: excitement and confidence
   * favour acting, and calm or a sense of being overwhelmed favour waiting
   */
  getEffectiveWeight(rule: PsiRule): number {
    if (!rule.emotionalModulation) return rule.weight;
    const { arousal, dominance } = this.emotion;
    return (
      rule.weight * (1 + (arousal - NEUTRAL.arousal) / 2 + (dominance - NEUTRAL.dominance) / 2)
    );
  }

  /**
   * Choose the applicable rule that does most for the most urgent demand
   */
  selectAction(): PsiRule | null {
    const merit = (rule: PsiRule) =>
      this.getEffectiveWeight(rule) *
      (this.demands.has(rule.goal) ? this.calculateUrgency(rule.goal) : UNKNOWN_URGENCY);

    return this.getRules()
      .filter((rule) => rule.context())
      .reduce<PsiRule | null>(
        (best, rule) => (best && merit(best) >= merit(rule) ? best : rule),
        null
      );
  }

  // ─── Emotion ────────────────────────────────────────────────

  setEmotionalState(emotion: Emotion): void {
    this.emotion = {
      valence: clamp(emotion.valence, -1, 1),
      arousal: clamp(emotion.arousal, 0, 1),
      dominance: clamp(emotion.dominance, 0, 1),
    };
  }

  getEmotionalState(): Emotion {
    return { ...this.emotion };
  }

  /**
   * React to something good or bad. Either is exciting, and only good things
   * feel like being in control.
   */
  processEvent({ type, magnitude }: PsiEvent): void {
    const direction = type === 'reward' ? 1 : -1;
    const { valence, arousal, dominance } = this.emotion;
    this.setEmotionalState({
      valence: valence + direction * magnitude,
      arousal: arousal + magnitude / 2,
      dominance: dominance + (direction * magnitude) / 2,
    });
  }

  // ─── Cycle ──────────────────────────────────────────────────

  /**
   * Let time pass, then act on whatever matters most
   *
   * @returns the rule that was followed and what its action returned, or null if
   *          no rule applied
   */
  step(): { rule: PsiRule; result: unknown } | null {
    for (const [id, demand] of this.demands) {
      if (demand.decayRate) {
        this.updateDemand(id, { currentValue: demand.currentValue - demand.decayRate });
      }
    }
    this.settleEmotion();

    const rule = this.selectAction();
    if (!rule) return null;

    const before = this.calculateUrgency(rule.goal);
    let result: unknown;
    try {
      result = rule.action();
    } catch (error) {
      logger.warn(`Action of rule ${rule.id} failed:`, error);
      this.processEvent({ type: 'punishment', magnitude: 0.2 });
      throw error;
    }

    const relief = before - this.calculateUrgency(rule.goal);
    if (relief !== 0) {
      this.processEvent({
        type: relief > 0 ? 'reward' : 'punishment',
        magnitude: Math.abs(relief) / 2,
      });
    }
    return { rule, result };
  }

  private settleEmotion(): void {
    const settle = (value: number, rest: number) => value + (rest - value) * EMOTION_DECAY;
    const { valence, arousal, dominance } = this.emotion;
    this.emotion = {
      valence: settle(valence, NEUTRAL.valence),
      arousal: settle(arousal, NEUTRAL.arousal),
      dominance: settle(dominance, NEUTRAL.dominance),
    };
  }

  // ─── Goals ──────────────────────────────────────────────────

  /**
   * Create a new goal
   */
  createGoal(name: string, priority: number): Goal {
    const goalId = `goal_${this.nextGoalId++}`;

    // Create goal atom in AtomSpace
    const goalAtom = this.atomSpace.addNode('ConceptNode', name, {
      strength: priority,
      confidence: 1.0,
    });

    const goal: Goal = {
      id: goalId,
      name,
      priority,
      satisfaction: 0,
      atomId: goalAtom.id,
    };

    this.goals.set(goalId, goal);
    logger.debug(`Created goal: ${name} (priority: ${priority})`);

    return goal;
  }

  /**
   * Update goal satisfaction
   */
  updateGoalSatisfaction(goalId: string, satisfaction: number): boolean {
    const goal = this.goals.get(goalId);
    if (!goal) return false;

    goal.satisfaction = Math.max(0, Math.min(1, satisfaction));

    // Update atom truth value
    if (goal.atomId) {
      this.atomSpace.setTruthValue(goal.atomId, {
        strength: goal.satisfaction,
        confidence: 1.0,
      });
    }

    return true;
  }

  /**
   * Select most important goal
   */
  selectGoal(): Goal | null {
    if (this.goals.size === 0) return null;

    let bestGoal: Goal | null = null;
    let bestScore = -Infinity;

    for (const goal of this.goals.values()) {
      // Score based on priority and lack of satisfaction
      const score = goal.priority * (1 - goal.satisfaction);

      if (score > bestScore) {
        bestScore = score;
        bestGoal = goal;
      }
    }

    if (bestGoal) {
      logger.debug(`Selected goal: ${bestGoal.name}`);
    }

    return bestGoal;
  }

  /**
   * Get system state
   */
  getState(): { goals: Goal[]; demands: Demand[]; emotion: Emotion } {
    return {
      goals: [...this.goals.values()],
      demands: this.getDemands(),
      emotion: this.getEmotionalState(),
    };
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
