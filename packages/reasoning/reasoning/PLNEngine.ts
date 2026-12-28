/**
 * PLN (Probabilistic Logic Networks) - Reasoning Engine
 *
 * PLN is a formal inference system that combines logic and probability theory
 * for uncertain reasoning. It's a core component of OpenCog's cognitive
 * architecture, implemented here as a kernel service.
 */

import { Atom, AtomSpace, AtomType, TruthValue } from '../atomspace/AtomSpace.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('PLNEngine');

export interface InferenceRule {
  name: string;
  /** Types of the atoms the rule reasons from */
  premises: string[];
  /** Type of the atom the rule concludes */
  conclusion: string;
  /** Add the conclusion to the space, or return null if the premises do not support one */
  apply: (premises: Atom[], atomSpace: AtomSpace) => Atom | null;
  /**
   * Premises worth trying. Rules whose premises must share an atom should walk
   * the graph here. Without this every combination of premises is tried.
   */
  candidates?: (atomSpace: AtomSpace) => Iterable<Atom[]>;
}

type Relation = 'ImplicationLink' | 'InheritanceLink';

/** A goal counts as proven above this strength */
const PROOF_THRESHOLD = 0.7;

/**
 * PLNEngine - Probabilistic reasoning at the kernel level
 *
 * The built-in rules, where S, M and P are atoms and → is a relation:
 *
 *   deduction    S→M, M→P          ⊢ S→P
 *   similarity   S~M, M→P          ⊢ S→P
 *   abduction    S→M, M observed   ⊢ S observed
 *   induction    M→S, M→P          ⊢ S→P
 *
 * Each step costs confidence, most for induction and abduction, which guess.
 * A conclusion never replaces something the space holds more confidently.
 */
export class PLNEngine {
  private atomSpace: AtomSpace;
  private rules: Map<string, InferenceRule>;
  private customRules: Set<string>;

  constructor(atomSpace: AtomSpace) {
    this.atomSpace = atomSpace;
    this.rules = new Map();
    this.customRules = new Set();
    this.initializeRules();
  }

  /**
   * Initialize standard PLN inference rules, surest first
   */
  private initializeRules(): void {
    for (const relation of ['ImplicationLink', 'InheritanceLink'] as const) {
      this.addRule({
        name: relation === 'ImplicationLink' ? 'deduction' : 'inheritance-deduction',
        premises: [relation, relation],
        conclusion: relation,
        candidates: function* (space) {
          for (const first of space.getAtomsByType(relation)) {
            for (const second of linksFrom(space, relation, first.outgoing![1])) {
              yield [first, second];
            }
          }
        },
        apply: ([first, second], space) =>
          conclude(
            space,
            relation,
            first.outgoing![0],
            second.outgoing![1],
            deductionFormula(first.truthValue, second.truthValue)
          ),
      });
    }

    this.addRule({
      name: 'similarity',
      premises: ['SimilarityLink', 'InheritanceLink'],
      conclusion: 'InheritanceLink',
      candidates: function* (space) {
        for (const similarity of space.getAtomsByType('SimilarityLink')) {
          for (const member of similarity.outgoing!) {
            for (const inheritance of linksFrom(space, 'InheritanceLink', member)) {
              yield [similarity, inheritance];
            }
          }
        }
      },
      apply: ([similarity, inheritance], space) => {
        const [known, property] = inheritance.outgoing!;
        const other = similarity.outgoing!.find((id) => id !== known);
        return other === undefined
          ? null
          : conclude(
              space,
              'InheritanceLink',
              other,
              property,
              similarityFormula(similarity.truthValue, inheritance.truthValue)
            );
      },
    });

    this.addRule({
      name: 'abduction',
      premises: ['ImplicationLink', 'EvaluationLink'],
      conclusion: 'EvaluationLink',
      candidates: function* (space) {
        for (const implication of space.getAtomsByType('ImplicationLink')) {
          const observed = space.findLink('EvaluationLink', [implication.outgoing![1]]);
          if (observed) yield [implication, observed];
        }
      },
      apply: ([implication, observed], space) =>
        addIfStronger(
          space,
          'EvaluationLink',
          [implication.outgoing![0]],
          abductionFormula(implication.truthValue, observed.truthValue)
        ),
    });

    this.addRule({
      name: 'induction',
      premises: ['InheritanceLink', 'InheritanceLink'],
      conclusion: 'InheritanceLink',
      candidates: function* (space) {
        for (const first of space.getAtomsByType('InheritanceLink')) {
          for (const second of linksFrom(space, 'InheritanceLink', first.outgoing![0])) {
            if (first !== second) yield [first, second];
          }
        }
      },
      apply: ([first, second], space) =>
        conclude(
          space,
          'InheritanceLink',
          first.outgoing![1],
          second.outgoing![1],
          inductionFormula(first.truthValue, second.truthValue)
        ),
    });
  }

  private addRule(rule: InferenceRule): void {
    this.rules.set(rule.name, rule);
    logger.debug(`Registered rule: ${rule.name}`);
  }

  /**
   * Register a new inference rule
   */
  registerRule(rule: InferenceRule): void {
    this.addRule(rule);
    this.customRules.add(rule.name);
  }

  /**
   * Draw conclusions from what is known, building on earlier ones, until nothing
   * new follows or the limit is reached
   *
   * @returns the atoms that were added or became more certain
   */
  forwardChain(maxInferences: number = 10): Atom[] {
    const concluded: Atom[] = [];

    for (let progress = true; progress && concluded.length < maxInferences; ) {
      progress = false;
      for (const rule of this.rules.values()) {
        for (const premises of [...this.candidatesFor(rule)]) {
          if (concluded.length >= maxInferences) return concluded;

          const conclusion = this.applyForNews(rule, premises);
          if (conclusion) {
            concluded.push(conclusion);
            progress = true;
          }
        }
      }
    }

    logger.debug(`Forward chaining: ${concluded.length} inferences`);
    return concluded;
  }

  /**
   * Apply a rule and return its conclusion only if it changed what is known
   */
  private applyForNews(rule: InferenceRule, premises: Atom[]): Atom | null {
    const size = this.atomSpace.getSize();
    const conclusion = rule.apply(premises, this.atomSpace);
    if (!conclusion) return null;
    // The built-in rules only return news. Others may repeat themselves.
    return !this.customRules.has(rule.name) || this.atomSpace.getSize() > size ? conclusion : null;
  }

  /**
   * Find out whether a goal follows from what is known, without adding to it
   *
   * Links of implication and inheritance are proven through chains of any of the
   * built-in rules that preserve truth. Rules registered separately are applied
   * once each, and may add their conclusions.
   *
   * @param maxDepth most steps in a proof
   */
  backwardChain(goal: Atom, maxDepth: number = 5): boolean {
    if (maxDepth <= 0) return false;
    if (goal.truthValue.strength > PROOF_THRESHOLD) return true;

    if (isRelation(goal) && goal.outgoing?.length === 2) {
      const [from, to] = goal.outgoing;
      const strength = this.deriveStrength(goal.type, from, to, maxDepth, new Set([from]));
      if (strength > PROOF_THRESHOLD) return true;
    }

    for (const name of this.customRules) {
      const rule = this.rules.get(name)!;
      if (rule.conclusion !== goal.type) continue;
      for (const premises of [...this.candidatesFor(rule)]) {
        const conclusion = rule.apply(premises, this.atomSpace);
        // Equal atoms are the same atom, so this compares content
        if (conclusion?.id === goal.id && conclusion.truthValue.strength > PROOF_THRESHOLD) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * The strength of the best argument that `from` leads to `to`
   */
  private deriveStrength(
    relation: Relation,
    from: string,
    to: string,
    depth: number,
    visited: Set<string>
  ): number {
    let best = 0;
    if (depth <= 0) return best;

    for (const { outgoing, truthValue } of linksFrom(this.atomSpace, relation, from)) {
      const next = outgoing![1];
      if (next === to) {
        best = Math.max(best, truthValue.strength);
      } else if (!visited.has(next)) {
        const rest = this.deriveStrength(
          relation,
          next,
          to,
          depth - 1,
          new Set([...visited, next])
        );
        best = Math.max(best, truthValue.strength * rest);
      }
    }

    if (relation === 'InheritanceLink') {
      for (const similarity of this.atomSpace.getIncoming(from)) {
        if (similarity.type !== 'SimilarityLink') continue;
        const other = similarity.outgoing!.find((id) => id !== from);
        if (other === undefined || visited.has(other)) continue;
        const rest = this.deriveStrength(
          relation,
          other,
          to,
          depth - 1,
          new Set([...visited, other])
        );
        best = Math.max(best, similarity.truthValue.strength * rest * SIMILARITY_DISCOUNT);
      }
    }

    return best;
  }

  private candidatesFor(rule: InferenceRule): Iterable<Atom[]> {
    return (
      rule.candidates?.(this.atomSpace) ??
      combinations(rule.premises.map((type) => this.atomSpace.getAtomsByType(type as AtomType)))
    );
  }
}

/** Every way to pick one atom from each list */
function* combinations(lists: Atom[][]): Iterable<Atom[]> {
  const [first, ...rest] = lists;
  if (!first) return;
  for (const atom of first) {
    if (rest.length === 0) {
      yield [atom];
    } else {
      for (const others of combinations(rest)) yield [atom, ...others];
    }
  }
}

function isRelation(atom: Atom): atom is Atom & { type: Relation } {
  return atom.type === 'ImplicationLink' || atom.type === 'InheritanceLink';
}

function linksFrom(space: AtomSpace, relation: Relation, from: string): Atom[] {
  return space
    .getIncoming(from)
    .filter(
      ({ type, outgoing }) => type === relation && outgoing?.length === 2 && outgoing[0] === from
    );
}

function conclude(
  space: AtomSpace,
  relation: Relation,
  from: string,
  to: string,
  truthValue: TruthValue
): Atom | null {
  // That something leads to itself is not news
  return from === to ? null : addIfStronger(space, relation, [from, to], truthValue);
}

function addIfStronger(
  space: AtomSpace,
  type: AtomType,
  outgoing: string[],
  truthValue: TruthValue
): Atom | null {
  const existing = space.findLink(type, outgoing);
  return existing && existing.truthValue.confidence >= truthValue.confidence
    ? null
    : space.addLink(type, outgoing, truthValue);
}

const SIMILARITY_DISCOUNT = 0.9;

function deductionFormula(tv1: TruthValue, tv2: TruthValue): TruthValue {
  return {
    strength: tv1.strength * tv2.strength,
    confidence: Math.min(tv1.confidence, tv2.confidence) * 0.9,
  };
}

function similarityFormula(tv1: TruthValue, tv2: TruthValue): TruthValue {
  return {
    strength: tv1.strength * tv2.strength * SIMILARITY_DISCOUNT,
    confidence: Math.min(tv1.confidence, tv2.confidence) * 0.8,
  };
}

function abductionFormula(tv1: TruthValue, tv2: TruthValue): TruthValue {
  return {
    strength: tv1.strength * tv2.strength * 0.8,
    confidence: Math.min(tv1.confidence, tv2.confidence) * 0.7,
  };
}

/** One shared example says little about the general case */
function inductionFormula(tv1: TruthValue, tv2: TruthValue): TruthValue {
  return {
    strength: tv1.strength * tv2.strength,
    confidence: Math.min(tv1.confidence, tv2.confidence) * 0.3,
  };
}
