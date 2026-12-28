/**
 * PatternMatcher - Hypergraph Pattern Matching Engine
 *
 * The pattern matcher is a core cognitive primitive that finds patterns
 * in the AtomSpace hypergraph. This is essential for reasoning, learning,
 * and knowledge discovery.
 */

import { Atom, AtomSpace, AtomType } from './AtomSpace.js';

export interface Pattern {
  type: AtomType;
  /** Exact name, or the variable's name when `variable` is set */
  name?: string;
  /** Match any atom of this type and bind it to `name` */
  variable?: boolean;
  /** Patterns for each member of a link, in order */
  outgoing?: Pattern[];
  /** Bind members of a link by position: { X: 0 } binds the first to X */
  variables?: Record<string, number>;
  /** Further conditions, all of which must hold */
  constraints?: Array<(atom: Atom) => boolean>;
  minStrength?: number;
  minConfidence?: number;
  /** Least short-term importance */
  minSTI?: number;
}

export interface MatchResult {
  bindings: Map<string, Atom>;
  matches: Atom[];
}

/**
 * PatternMatcher - Kernel-level pattern matching for cognitive operations
 */
export class PatternMatcher {
  private atomSpace: AtomSpace;

  constructor(atomSpace: AtomSpace) {
    this.atomSpace = atomSpace;
  }

  /**
   * Match a pattern against the AtomSpace
   */
  match(pattern: Pattern): MatchResult[] {
    const results: MatchResult[] = [];

    // Get candidate atoms based on pattern type
    const candidates = pattern.type
      ? this.atomSpace.getAtomsByType(pattern.type)
      : this.atomSpace.getAllAtoms();

    for (const atom of candidates) {
      const bindings = new Map<string, Atom>();
      if (this.matchAtom(pattern, atom, bindings)) {
        results.push({
          bindings,
          matches: [atom],
        });
      }
    }

    return results;
  }

  /**
   * Find the atoms that match a pattern
   */
  findPattern(pattern: Pattern): Atom[] {
    return this.match(pattern).map((result) => result.matches[0]);
  }

  /**
   * Find what each variable of a pattern can stand for, one result per match
   */
  matchWithVariables(pattern: Pattern): Array<Record<string, Atom>> {
    return this.match(pattern).map((result) => Object.fromEntries(result.bindings));
  }

  /**
   * Find every chain of links of one type that leads away from an atom
   *
   * @param maxDepth most links to follow
   * @returns the ids along each chain, starting with the given atom, shortest
   *          first. A chain never visits an atom twice.
   */
  findTransitive(type: AtomType, startId: string, maxDepth: number = 5): string[][] {
    const found: string[][] = [];
    let frontier: string[][] = this.atomSpace.getAtom(startId) ? [[startId]] : [];

    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
      frontier = frontier.flatMap((chain) => {
        const end = chain[chain.length - 1];
        return this.atomSpace
          .getIncoming(end)
          .filter((link) => link.type === type && link.outgoing?.[0] === end)
          .map((link) => link.outgoing![1])
          .filter((next) => next !== undefined && !chain.includes(next))
          .map((next) => [...chain, next]);
      });
      found.push(...frontier);
    }

    return found;
  }

  /**
   * Match a pattern recursively against an atom
   */
  private matchAtom(pattern: Pattern, atom: Atom, bindings: Map<string, Atom>): boolean {
    // Check type match
    if (pattern.type && pattern.type !== atom.type) {
      return false;
    }

    // Check name match (if not a variable)
    if (pattern.name && !pattern.variable) {
      if (pattern.name !== atom.name) {
        return false;
      }
    }

    if (
      atom.truthValue.strength < (pattern.minStrength ?? 0) ||
      atom.truthValue.confidence < (pattern.minConfidence ?? 0) ||
      atom.attentionValue.sti < (pattern.minSTI ?? -Infinity)
    ) {
      return false;
    }

    // Handle variable binding
    if (pattern.variable && pattern.name && !bind(bindings, pattern.name, atom)) {
      return false;
    }
    for (const [name, position] of Object.entries(pattern.variables ?? {})) {
      const member = this.atomSpace.getAtom(atom.outgoing?.[position] ?? '');
      if (!member || !bind(bindings, name, member)) {
        return false;
      }
    }

    // Match outgoing atoms for links
    if (pattern.outgoing) {
      if (pattern.outgoing.length !== atom.outgoing?.length) {
        return false;
      }

      for (let i = 0; i < pattern.outgoing.length; i++) {
        const subPattern = pattern.outgoing[i];
        const subAtomId = atom.outgoing[i];
        const subAtom = this.atomSpace.getAtom(subAtomId);

        if (!subAtom || !this.matchAtom(subPattern, subAtom, bindings)) {
          return false;
        }
      }
    }

    return (pattern.constraints ?? []).every((holds) => holds(atom));
  }

  /**
   * Find atoms similar to a given atom
   */
  findSimilar(atomId: string, threshold: number = 0.5): Atom[] {
    const atom = this.atomSpace.getAtom(atomId);
    if (!atom) return [];

    const similar: Atom[] = [];
    const candidates = this.atomSpace.getAtomsByType(atom.type);

    for (const candidate of candidates) {
      if (candidate.id === atomId) continue;

      const similarity = this.calculateSimilarity(atom, candidate);
      if (similarity >= threshold) {
        similar.push(candidate);
      }
    }

    return similar;
  }

  /**
   * Calculate similarity between two atoms
   */
  private calculateSimilarity(atom1: Atom, atom2: Atom): number {
    // Simple similarity based on structure and truth values
    if (atom1.type !== atom2.type) return 0;

    let similarity = 0;

    // Name similarity
    if (atom1.name && atom2.name && atom1.name === atom2.name) {
      similarity += 0.4;
    }

    // Truth value similarity
    const tvSim = 1 - Math.abs(atom1.truthValue.strength - atom2.truthValue.strength);
    similarity += tvSim * 0.3;

    // Structural similarity for links
    if (atom1.outgoing && atom2.outgoing) {
      if (atom1.outgoing.length === atom2.outgoing.length) {
        similarity += 0.3;
      }
    }

    return similarity;
  }

  /**
   * Find every way to satisfy several patterns at once. A variable that appears
   * in more than one of them stands for the same atom in each.
   */
  query(patterns: Pattern[]): MatchResult[] {
    if (patterns.length === 0) return [];

    return patterns.reduce<MatchResult[]>(
      (partial, pattern) => {
        const matches = this.match(pattern);
        return partial.flatMap((soFar) =>
          matches.flatMap((match) => {
            const bindings = new Map(soFar.bindings);
            const consistent = [...match.bindings].every(([name, atom]) =>
              bind(bindings, name, atom)
            );
            return consistent ? [{ bindings, matches: [...soFar.matches, ...match.matches] }] : [];
          })
        );
      },
      [{ bindings: new Map(), matches: [] }]
    );
  }
}

/** Bind a variable, unless it already stands for a different atom */
function bind(bindings: Map<string, Atom>, name: string, atom: Atom): boolean {
  const existing = bindings.get(name);
  if (existing && existing.id !== atom.id) return false;
  bindings.set(name, atom);
  return true;
}
