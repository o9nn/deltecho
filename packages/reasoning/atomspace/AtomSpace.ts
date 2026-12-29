/**
 * AtomSpace - Hypergraph Knowledge Representation
 *
 * The AtomSpace is the central knowledge store in OpenCog, implemented as
 * a kernel module. It uses a weighted labeled hypergraph to represent
 * knowledge, where nodes represent concepts and links represent relationships.
 */

export type AtomType =
  | 'ConceptNode'
  | 'PredicateNode'
  | 'VariableNode'
  | 'NumberNode'
  | 'ListLink'
  | 'InheritanceLink'
  | 'SimilarityLink'
  | 'ImplicationLink'
  | 'EvaluationLink'
  | 'ExecutionLink';

export interface TruthValue {
  strength: number; // [0, 1] confidence in truth
  confidence: number; // [0, 1] amount of evidence
}

export interface AttentionValue {
  sti: number; // Short-term importance
  lti: number; // Long-term importance
  vlti: number; // Very long-term importance
}

export interface Atom {
  id: string;
  type: AtomType;
  name?: string;
  outgoing?: string[]; // For links: IDs of connected atoms
  truthValue: TruthValue;
  attentionValue: AttentionValue;
  timestamp: number;
}

/** Links whose members have no order, so that (A B) and (B A) are one link */
const UNORDERED_LINKS: ReadonlySet<AtomType> = new Set<AtomType>(['SimilarityLink']);

/**
 * AtomSpace - Kernel-level hypergraph knowledge store
 *
 * An atom is identified by what it says: its type together with its name or its
 * members. Adding the same atom twice returns the existing one, updated with any
 * truth value given. This is what makes the space a graph of concepts rather
 * than a log of mentions, and it lets inference recognise what is already known.
 */
export class AtomSpace {
  private atoms: Map<string, Atom>;
  private nameIndex: Map<string, Set<string>>;
  private typeIndex: Map<AtomType, Set<string>>;
  private incomingIndex: Map<string, Set<string>>;
  /** From an atom's content to its id */
  private identity: Map<string, string>;
  private nextId: number;

  constructor() {
    this.atoms = new Map();
    this.nameIndex = new Map();
    this.typeIndex = new Map();
    this.incomingIndex = new Map();
    this.identity = new Map();
    this.nextId = 1;
  }

  /**
   * Add a node to the AtomSpace
   */
  addNode(type: AtomType, name: string, tv?: Partial<TruthValue>): Atom {
    const atom = this.intern({ type, name }, tv);

    const named = this.nameIndex.get(name) ?? new Set();
    this.nameIndex.set(name, named.add(atom.id));
    return atom;
  }

  /**
   * Add a link to the AtomSpace
   *
   * @throws if a member is not in the space
   */
  addLink(type: AtomType, outgoing: string[], tv?: Partial<TruthValue>): Atom {
    const missing = outgoing.find((id) => !this.atoms.has(id));
    if (missing !== undefined) {
      throw new Error(`Cannot link ${missing}: it is not in the AtomSpace`);
    }

    const atom = this.intern({ type, outgoing: [...outgoing] }, tv);
    for (const targetId of outgoing) {
      const incoming = this.incomingIndex.get(targetId) ?? new Set();
      this.incomingIndex.set(targetId, incoming.add(atom.id));
    }
    return atom;
  }

  /**
   * Find a link by its type and members, without creating it
   */
  findLink(type: AtomType, outgoing: string[]): Atom | undefined {
    const id = this.identity.get(contentKey({ type, outgoing }));
    return id === undefined ? undefined : this.atoms.get(id);
  }

  /**
   * Return the atom with this content, creating it if it is new
   */
  private intern(
    content: Pick<Atom, 'type' | 'name' | 'outgoing'>,
    tv?: Partial<TruthValue>
  ): Atom {
    const key = contentKey(content);
    const existing = this.atoms.get(this.identity.get(key) ?? '');
    if (existing) {
      if (tv) existing.truthValue = { ...existing.truthValue, ...tv };
      return existing;
    }

    const atom: Atom = {
      id: `atom_${this.nextId++}`,
      ...content,
      truthValue: { strength: tv?.strength ?? 1.0, confidence: tv?.confidence ?? 1.0 },
      attentionValue: { sti: 0, lti: 0, vlti: 0 },
      timestamp: Date.now(),
    };
    this.atoms.set(atom.id, atom);
    this.identity.set(key, atom.id);

    const typed = this.typeIndex.get(atom.type) ?? new Set();
    this.typeIndex.set(atom.type, typed.add(atom.id));
    return atom;
  }

  /**
   * Get an atom by ID
   */
  getAtom(id: string): Atom | undefined {
    return this.atoms.get(id);
  }

  /**
   * Get atoms by name
   */
  getAtomsByName(name: string): Atom[] {
    const ids = this.nameIndex.get(name);
    if (!ids) return [];
    return Array.from(ids)
      .map((id) => this.atoms.get(id)!)
      .filter((a) => a);
  }

  /**
   * Get atoms by type
   */
  getAtomsByType(type: AtomType): Atom[] {
    const ids = this.typeIndex.get(type);
    if (!ids) return [];
    return Array.from(ids)
      .map((id) => this.atoms.get(id)!)
      .filter((a) => a);
  }

  /**
   * Get incoming links for an atom
   */
  getIncoming(atomId: string): Atom[] {
    const ids = this.incomingIndex.get(atomId);
    if (!ids) return [];
    return Array.from(ids)
      .map((id) => this.atoms.get(id)!)
      .filter((a) => a);
  }

  /**
   * Get outgoing atoms for a link
   */
  getOutgoing(atomId: string): Atom[] {
    const atom = this.atoms.get(atomId);
    if (!atom || !atom.outgoing) return [];
    return atom.outgoing.map((id) => this.atoms.get(id)!).filter((a) => a);
  }

  /**
   * Update truth value of an atom
   */
  setTruthValue(atomId: string, tv: TruthValue): boolean {
    const atom = this.atoms.get(atomId);
    if (!atom) return false;
    atom.truthValue = tv;
    return true;
  }

  /**
   * Update attention value of an atom
   */
  setAttentionValue(atomId: string, av: AttentionValue): boolean {
    const atom = this.atoms.get(atomId);
    if (!atom) return false;
    atom.attentionValue = av;
    return true;
  }

  /**
   * Remove an atom from the AtomSpace, along with every link that contains it
   */
  removeAtom(atomId: string): boolean {
    const atom = this.atoms.get(atomId);
    if (!atom) return false;

    for (const link of this.getIncoming(atomId)) {
      this.removeAtom(link.id);
    }
    this.identity.delete(contentKey(atom));

    // Remove from indices
    if (atom.name) {
      const names = this.nameIndex.get(atom.name);
      if (names) {
        names.delete(atomId);
        if (names.size === 0) {
          this.nameIndex.delete(atom.name);
        }
      }
    }

    const types = this.typeIndex.get(atom.type);
    if (types) {
      types.delete(atomId);
      if (types.size === 0) {
        this.typeIndex.delete(atom.type);
      }
    }

    // Remove from incoming index
    if (atom.outgoing) {
      for (const targetId of atom.outgoing) {
        const incoming = this.incomingIndex.get(targetId);
        if (incoming) {
          incoming.delete(atomId);
          if (incoming.size === 0) {
            this.incomingIndex.delete(targetId);
          }
        }
      }
    }

    this.atoms.delete(atomId);
    return true;
  }

  /**
   * Write the space out as JSON, or only some atoms and whatever they contain
   */
  serialize(atoms: Iterable<Atom> = this.atoms.values()): string {
    const included = new Set<Atom>();
    const include = (atom: Atom) => {
      for (const id of atom.outgoing ?? []) include(this.atoms.get(id)!);
      included.add(atom);
    };
    for (const atom of atoms) include(atom);
    return JSON.stringify([...included]);
  }

  /**
   * Add the atoms of a serialized space to this one. Atoms that are already here
   * keep whichever truth value is more confident.
   *
   * @returns the atoms that were new
   */
  merge(serialized: string): Atom[] {
    const ids = new Map<string, string>();
    const added: Atom[] = [];

    // Members are always written before the links that contain them
    for (const { id, type, name, outgoing, truthValue, attentionValue } of JSON.parse(
      serialized
    ) as Atom[]) {
      const size = this.atoms.size;
      const atom = outgoing
        ? this.addLink(
            type,
            outgoing.map((member) => {
              const local = ids.get(member);
              if (local === undefined) throw new Error(`Serialized AtomSpace lacks ${member}`);
              return local;
            })
          )
        : this.addNode(type, name ?? '');
      ids.set(id, atom.id);

      if (this.atoms.size > size) {
        atom.truthValue = truthValue;
        atom.attentionValue = attentionValue;
        added.push(atom);
      } else if (truthValue.confidence > atom.truthValue.confidence) {
        atom.truthValue = truthValue;
      }
    }
    return added;
  }

  /**
   * Get total number of atoms
   */
  getSize(): number {
    return this.atoms.size;
  }

  /**
   * Clear all atoms from the AtomSpace
   */
  clear(): void {
    this.atoms.clear();
    this.nameIndex.clear();
    this.typeIndex.clear();
    this.incomingIndex.clear();
    this.identity.clear();
  }

  /**
   * Get all atoms
   */
  getAllAtoms(): Atom[] {
    return Array.from(this.atoms.values());
  }
}

function contentKey({ type, name, outgoing }: Pick<Atom, 'type' | 'name' | 'outgoing'>): string {
  if (!outgoing) return JSON.stringify([type, name]);
  return JSON.stringify([type, UNORDERED_LINKS.has(type) ? [...outgoing].sort() : outgoing]);
}
