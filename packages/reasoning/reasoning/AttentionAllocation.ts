/**
 * Attention Allocation - Cognitive Resource Management
 *
 * The attention allocation system manages cognitive resources by directing
 * processing power to the most important atoms. This is implemented as a
 * kernel scheduler for cognitive processes.
 */

import { Atom, AtomSpace } from '../atomspace/AtomSpace.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('AttentionAllocation');

export interface AttentionConfig {
  maxSTI: number;
  minSTI: number;
  forgettingRate: number;
  hebbianLearningRate: number;
  importanceSpreadingRate: number;
}

/**
 * AttentionAllocation - Kernel-level cognitive resource scheduler
 */
export class AttentionAllocation {
  private atomSpace: AtomSpace;
  private config: AttentionConfig;
  private attentionalFocus: Set<string>;

  constructor(atomSpace: AtomSpace, config: Partial<AttentionConfig> = {}) {
    this.atomSpace = atomSpace;
    this.config = {
      maxSTI: 1000,
      minSTI: -1000,
      forgettingRate: 0.01,
      hebbianLearningRate: 0.1,
      importanceSpreadingRate: 0.5,
      ...config,
    };
    this.attentionalFocus = new Set();
  }

  /**
   * Update attention values across the AtomSpace
   */
  updateAttention(): void {
    const atoms = this.atomSpace.getAllAtoms();

    for (const atom of atoms) {
      this.applyForgetting(atom);
    }
    this.spreadImportance(atoms);
    this.attentionalFocus = new Set(
      atoms.filter((atom) => this.isInFocus(atom)).map((atom) => atom.id)
    );

    logger.debug(`Attentional focus: ${this.attentionalFocus.size} atoms`);
  }

  /**
   * Apply forgetting to an atom - decay STI over time
   */
  private applyForgetting(atom: Atom): void {
    const currentSTI = atom.attentionValue.sti;
    const newSTI = currentSTI * (1 - this.config.forgettingRate);

    this.atomSpace.setAttentionValue(atom.id, {
      ...atom.attentionValue,
      sti: Math.max(this.config.minSTI, newSTI),
    });
  }

  /**
   * Spread importance to connected atoms (importance diffusion)
   *
   * What an atom gives, it no longer has, so attention moves around the graph
   * without growing. All atoms give at once, so their order does not matter.
   */
  private spreadImportance(atoms: Atom[]): void {
    const change = new Map<string, number>();
    const add = (id: string, amount: number) => change.set(id, (change.get(id) ?? 0) + amount);

    for (const atom of atoms) {
      const connected = [
        ...this.atomSpace.getIncoming(atom.id),
        ...this.atomSpace.getOutgoing(atom.id),
      ];
      const given = atom.attentionValue.sti * this.config.importanceSpreadingRate;
      if (connected.length === 0 || given <= 0) continue;

      add(atom.id, -given);
      for (const target of connected) add(target.id, given / connected.length);
    }

    for (const atom of atoms) {
      this.setSTI(atom, atom.attentionValue.sti + (change.get(atom.id) ?? 0));
    }
  }

  private setSTI(atom: Atom, sti: number): void {
    this.atomSpace.setAttentionValue(atom.id, {
      ...atom.attentionValue,
      sti: Math.min(this.config.maxSTI, Math.max(this.config.minSTI, sti)),
    });
  }

  private isInFocus(atom: Atom): boolean {
    return atom.attentionValue.sti >= this.config.maxSTI * 0.5;
  }

  /**
   * Stimulate an atom - increase its importance
   */
  stimulate(atomId: string, amount: number): void {
    const atom = this.atomSpace.getAtom(atomId);
    if (!atom) return;

    this.setSTI(atom, atom.attentionValue.sti + amount);
    if (this.isInFocus(atom)) this.attentionalFocus.add(atomId);

    logger.debug(`Stimulated atom ${atomId}: STI = ${atom.attentionValue.sti}`);
  }

  /**
   * Get atoms in attentional focus
   */
  getAttentionalFocus(): Atom[] {
    return Array.from(this.attentionalFocus)
      .map((id) => this.atomSpace.getAtom(id))
      .filter((a): a is Atom => a !== undefined);
  }

  /**
   * Apply Hebbian learning - strengthen connections between co-active atoms
   */
  applyHebbianLearning(atom1Id: string, atom2Id: string): void {
    const atom1 = this.atomSpace.getAtom(atom1Id);
    const atom2 = this.atomSpace.getAtom(atom2Id);

    if (!atom1 || !atom2) return;

    // Find or create link between atoms
    const links = this.atomSpace.getIncoming(atom1Id);
    let link = links.find((l) => l.outgoing?.includes(atom1Id) && l.outgoing?.includes(atom2Id));

    if (!link) {
      // Create new link
      link = this.atomSpace.addLink('SimilarityLink', [atom1Id, atom2Id], {
        strength: 0.1,
        confidence: 0.5,
      });
    }

    // Strengthen the link
    const newStrength = Math.min(1.0, link.truthValue.strength + this.config.hebbianLearningRate);

    this.atomSpace.setTruthValue(link.id, {
      strength: newStrength,
      confidence: link.truthValue.confidence,
    });

    logger.debug('Applied Hebbian learning');
  }

  /**
   * Rent collection - remove low-importance atoms
   * Default threshold for removal is when STI < -100 and LTI < 0
   */
  collectRent(stiThreshold: number = -100, ltiThreshold: number = 0): number {
    const atoms = this.atomSpace.getAllAtoms();
    let removed = 0;

    const forgettable = (atom: Atom) =>
      atom.attentionValue.sti < stiThreshold && atom.attentionValue.lti < ltiThreshold;

    // Links depend on their members, so an atom stays while a link needs it.
    // Newest first, because a link is always newer than its members.
    for (const atom of atoms.reverse()) {
      if (forgettable(atom) && this.atomSpace.getIncoming(atom.id).length === 0) {
        this.atomSpace.removeAtom(atom.id);
        removed++;
      }
    }

    logger.debug(`Rent collection: removed ${removed} atoms`);
    return removed;
  }

  /**
   * Get attention statistics
   */
  getStats(): {
    focusSize: number;
    avgSTI: number;
    maxSTI: number;
    minSTI: number;
  } {
    const atoms = this.atomSpace.getAllAtoms();
    if (atoms.length === 0) {
      return { focusSize: 0, avgSTI: 0, maxSTI: 0, minSTI: 0 };
    }

    const stis = atoms.map((a) => a.attentionValue.sti);
    const sum = stis.reduce((a, b) => a + b, 0);

    return {
      focusSize: this.attentionalFocus.size,
      avgSTI: sum / atoms.length,
      maxSTI: stis.reduce((a, b) => Math.max(a, b)),
      minSTI: stis.reduce((a, b) => Math.min(a, b)),
    };
  }
}
