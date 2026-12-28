/**
 * Inferno Kernel - Core AGI Operating System
 *
 * Runs cognition the way an operating system runs programs. The kernel owns one
 * AtomSpace and the engines that work on it. Processes are scheduled by
 * priority, and each gets its turn in every reasoning cycle.
 */

import { AtomSpace, type Atom } from '../atomspace/AtomSpace.js';
import { PatternMatcher } from '../atomspace/PatternMatcher.js';
import { DistributedCoordinator } from '../distributed/DistributedCoordinator.js';
import { AttentionAllocation } from '../reasoning/AttentionAllocation.js';
import { MOSES, type OptimizeOptions, type OptimizeResult } from '../reasoning/MOSES.js';
import { OpenPsi } from '../reasoning/OpenPsi.js';
import { PLNEngine } from '../reasoning/PLNEngine.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('InfernoKernel');

export interface KernelConfig {
  /** Atoms to keep. Beyond this, the least important are forgotten. */
  maxAtoms: number;
  /** Processes that may exist at once */
  maxThreads: number;
  /** Other kernels, as host:port */
  distributedNodes: string[];
  /** Inferences that a reasoning process may draw per cycle */
  reasoningDepth: number;
  /** Attention that an attention process gives out per cycle */
  attentionBudget: number;
}

export type CognitiveProcessType = 'reasoning' | 'learning' | 'attention' | 'motivation';

export interface CognitiveProcess {
  pid: number;
  type: CognitiveProcessType;
  priority: number;
  state: 'running' | 'waiting' | 'sleeping' | 'zombie';
}

export interface KernelStats {
  uptime: number;
  totalAtoms: number;
  activeProcesses: number;
  reasoningCycles: number;
  /** Approximate size of the AtomSpace in bytes */
  memoryUsage: number;
}

export interface CycleResult {
  /** What was concluded in this cycle */
  inferred: Atom[];
  /** What was learned, by the name it was asked for */
  learned: Record<string, OptimizeResult>;
  /** Id of the psi rule that was acted on */
  acted: string | null;
}

const DEFAULT_CONFIG: KernelConfig = {
  maxAtoms: 1_000_000,
  maxThreads: 16,
  distributedNodes: [],
  reasoningDepth: 10,
  attentionBudget: 1000,
};

/** A rough average for an atom together with its index entries */
const BYTES_PER_ATOM = 500;

/**
 * InfernoKernel - The core AGI operating system kernel
 */
export class InfernoKernel {
  readonly atomSpace: AtomSpace;
  readonly patterns: PatternMatcher;
  readonly pln: PLNEngine;
  readonly moses: MOSES;
  readonly attention: AttentionAllocation;
  readonly psi: OpenPsi;
  readonly coordinator: DistributedCoordinator;

  private config: KernelConfig;
  private processes: Map<number, CognitiveProcess> = new Map();
  private lessons: Map<string, OptimizeOptions> = new Map();
  private nextPid = 1;
  private bootTime: number | null = null;
  private reasoningCycles = 0;

  constructor(config: Partial<KernelConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.atomSpace = new AtomSpace();
    this.patterns = new PatternMatcher(this.atomSpace);
    this.pln = new PLNEngine(this.atomSpace);
    this.moses = new MOSES(this.atomSpace);
    this.attention = new AttentionAllocation(this.atomSpace);
    this.psi = new OpenPsi(this.atomSpace);
    this.coordinator = new DistributedCoordinator(this.atomSpace);
  }

  /**
   * Boot the kernel with one process of each kind
   */
  async boot(): Promise<void> {
    if (this.isRunning()) return;
    this.bootTime = Date.now();

    for (const address of this.config.distributedNodes) {
      this.coordinator.registerPeer(address);
    }
    this.createCognitiveProcess('motivation', 3);
    this.createCognitiveProcess('attention', 2);
    this.createCognitiveProcess('reasoning', 1);
    this.createCognitiveProcess('learning', 0);

    logger.info(
      `AGI kernel booted with ${this.processes.size} processes and ${this.config.distributedNodes.length} peers`
    );
  }

  isRunning(): boolean {
    return this.bootTime !== null;
  }

  // ─── Processes ──────────────────────────────────────────────

  /**
   * Kernel syscall: Create a new cognitive process
   *
   * @throws when there are too many already
   */
  createCognitiveProcess(type: CognitiveProcessType, priority: number = 0): number {
    if (this.processes.size >= this.config.maxThreads) {
      throw new Error(`Cannot run more than ${this.config.maxThreads} processes`);
    }
    const pid = this.nextPid++;
    this.processes.set(pid, { pid, type, priority, state: 'waiting' });
    logger.debug(`Created ${type} process with PID ${pid}`);
    return pid;
  }

  /**
   * Kernel syscall: Terminate a cognitive process
   */
  terminateCognitiveProcess(pid: number): boolean {
    const process = this.processes.get(pid);
    if (!process) return false;
    process.state = 'zombie';
    this.processes.delete(pid);
    logger.debug(`Terminated process PID ${pid}`);
    return true;
  }

  /**
   * Kernel syscall: Pause a process, or let it continue
   */
  setSleeping(pid: number, sleeping: boolean): boolean {
    const process = this.processes.get(pid);
    if (!process) return false;
    process.state = sleeping ? 'sleeping' : 'waiting';
    return true;
  }

  /**
   * Kernel syscall: Get process information
   */
  getProcessInfo(pid: number): CognitiveProcess | undefined {
    return this.processes.get(pid);
  }

  /**
   * Kernel syscall: List all active cognitive processes
   */
  listProcesses(): CognitiveProcess[] {
    return [...this.processes.values()];
  }

  // ─── Cognition ──────────────────────────────────────────────

  /**
   * Ask for something to be learned from examples. The next learning process to
   * run stores what it finds in the AtomSpace under this name.
   */
  learn(name: string, options: OptimizeOptions): void {
    this.lessons.set(name, options);
  }

  /**
   * Give every process that is not asleep one turn, most important first
   *
   * @throws if the kernel is not running
   */
  async executeReasoningCycle(): Promise<CycleResult> {
    if (!this.isRunning()) throw new Error('The kernel has not been booted');
    this.reasoningCycles++;

    const cycle: CycleResult = { inferred: [], learned: {}, acted: null };
    const ready = this.listProcesses()
      .filter((process) => process.state === 'waiting')
      .sort((a, b) => b.priority - a.priority);

    for (const process of ready) {
      process.state = 'running';
      try {
        this.runProcess(process.type, cycle);
      } catch (error) {
        logger.warn(`Process ${process.pid} (${process.type}) failed this cycle:`, error);
      } finally {
        // It may have been put to sleep or terminated while it ran
        if (process.state === 'running') process.state = 'waiting';
      }
    }

    this.reclaimMemory();
    return cycle;
  }

  private runProcess(type: CognitiveProcessType, cycle: CycleResult): void {
    switch (type) {
      case 'motivation':
        cycle.acted = this.psi.step()?.rule.id ?? cycle.acted;
        break;

      case 'attention':
        this.attention.updateAttention();
        break;

      case 'reasoning': {
        const inferred = this.pln.forwardChain(this.config.reasoningDepth);
        // New conclusions deserve attention
        for (const atom of inferred) {
          this.attention.stimulate(atom.id, this.config.attentionBudget / inferred.length);
        }
        cycle.inferred.push(...inferred);
        break;
      }

      case 'learning':
        for (const [name, options] of this.lessons) {
          this.lessons.delete(name);
          const result = this.moses.optimize(options);
          this.moses.store(name, result.bestProgram);
          cycle.learned[name] = result;
        }
        break;
    }
  }

  /**
   * Forget the least important atoms that nothing depends on, until few enough
   * are left
   */
  private reclaimMemory(): void {
    let excess = this.atomSpace.getSize() - this.config.maxAtoms;
    while (excess > 0) {
      const unused = this.atomSpace
        .getAllAtoms()
        .filter((atom) => this.atomSpace.getIncoming(atom.id).length === 0)
        .sort((a, b) => a.attentionValue.sti - b.attentionValue.sti)
        .slice(0, excess);
      for (const atom of unused) this.atomSpace.removeAtom(atom.id);
      excess -= unused.length;
    }
  }

  // ─── Status ─────────────────────────────────────────────────

  /**
   * Get kernel statistics
   */
  getStats(): KernelStats {
    const totalAtoms = this.atomSpace.getSize();
    return {
      uptime: this.bootTime === null ? 0 : Date.now() - this.bootTime,
      totalAtoms,
      activeProcesses: this.processes.size,
      reasoningCycles: this.reasoningCycles,
      memoryUsage: totalAtoms * BYTES_PER_ATOM,
    };
  }

  /**
   * Shutdown the kernel gracefully. What it knows stays in the AtomSpace.
   */
  async shutdown(): Promise<void> {
    for (const pid of [...this.processes.keys()]) {
      this.terminateCognitiveProcess(pid);
    }
    this.bootTime = null;
    logger.info('AGI kernel shut down');
  }
}
