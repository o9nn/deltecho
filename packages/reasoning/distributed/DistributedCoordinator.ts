/**
 * Distributed Coordinator - Multi-Node AGI Coordination
 *
 * Lets several kernels share what they know and divide work. Each coordinator
 * sends messages through a transport and answers those it is handed. Over HTTP,
 * a node passes the body of each request it receives to `receive` and sends back
 * the result:
 *
 *   app.post('/', async (req, res) => res.json(await coordinator.receive(req.body)));
 *
 * Messages are not authenticated. Only accept them from kernels you trust.
 */

import { Atom, AtomSpace } from '../atomspace/AtomSpace.js';
import { PatternMatcher, type Pattern } from '../atomspace/PatternMatcher.js';
import { MOSES, type OptimizeOptions, type OptimizeResult } from '../reasoning/MOSES.js';
import { PLNEngine } from '../reasoning/PLNEngine.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('DistributedCoordinator');

export interface NodeInfo {
  nodeId: string;
  address: string;
  port: number;
  capabilities: TaskType[];
  /** Tasks the node is working on for this coordinator */
  load: number;
  lastHeartbeat: number;
}

export type TaskType = 'reasoning' | 'learning' | 'pattern-matching';

export interface DistributedTask {
  taskId: string;
  type: TaskType;
  /** The knowledge to work with, from `AtomSpace.serialize` */
  atomSpaceSnapshot: string;
  /** What to do: a limit on inferences, options for learning, or a pattern */
  payload?: number | OptimizeOptions | Pattern;
  assignedNode?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  result?: TaskResult;
  error?: string;
}

/**
 * A serialized AtomSpace with the snapshot and all that followed from it, a
 * learned program, or the atoms that matched
 */
export type TaskResult = string | OptimizeResult | Atom[];

export type PeerMessage =
  | { kind: 'ping' }
  | { kind: 'sync'; atoms: string }
  | { kind: 'task'; task: Pick<DistributedTask, 'type' | 'atomSpaceSnapshot' | 'payload'> };

/** Delivers a message to a node and resolves to its answer */
export type PeerTransport = (node: NodeInfo, message: PeerMessage) => Promise<unknown>;

export interface CoordinatorConfig {
  nodeId: string;
  heartbeatInterval: number;
  taskTimeout: number;
  /** Nodes, including this one, that should hold each atom */
  replicationFactor: number;
  transport: PeerTransport;
}

const ALL_TASKS: TaskType[] = ['reasoning', 'learning', 'pattern-matching'];
const DEFAULT_PORT = 8080;
const DEFAULT_INFERENCES = 100;

/**
 * DistributedCoordinator - Kernel-level distributed AGI coordination
 */
export class DistributedCoordinator {
  private config: CoordinatorConfig;
  private nodes: Map<string, NodeInfo> = new Map();
  private tasks: Map<string, DistributedTask> = new Map();
  private localAtomSpace: AtomSpace;
  private nextTaskId = 1;

  constructor(localAtomSpace: AtomSpace, config: Partial<CoordinatorConfig> = {}) {
    this.localAtomSpace = localAtomSpace;
    this.config = {
      nodeId: `node_${Math.random().toString(36).slice(2, 11)}`,
      heartbeatInterval: 5000,
      taskTimeout: 30000,
      replicationFactor: 2,
      transport: httpTransport,
      ...config,
    };
    this.registerNode({
      nodeId: this.config.nodeId,
      address: 'localhost',
      port: DEFAULT_PORT,
      capabilities: ALL_TASKS,
      load: 0,
    });
  }

  // ─── Nodes ──────────────────────────────────────────────────

  /**
   * Register a new node in the distributed system
   */
  registerNode(node: Omit<NodeInfo, 'lastHeartbeat'>): void {
    this.nodes.set(node.nodeId, { ...node, lastHeartbeat: Date.now() });
    logger.debug(`Registered node ${node.nodeId}`);
  }

  /**
   * Register a kernel that can do everything, by its address
   *
   * @param address host:port
   * @returns the id of the node, which is its address
   */
  registerPeer(address: string): string {
    const { hostname, port } = new URL(`http://${address}`);
    this.registerNode({
      nodeId: address,
      address: hostname,
      port: Number(port) || DEFAULT_PORT,
      capabilities: ALL_TASKS,
      load: 0,
    });
    return address;
  }

  /**
   * Record that a node is alive
   */
  heartbeat(nodeId: string): void {
    const node = this.nodes.get(nodeId);
    if (node) node.lastHeartbeat = Date.now();
  }

  /**
   * Ask every other node whether it is there, and forget those that have been
   * silent for too long
   *
   * @returns the ids of the nodes that were forgotten
   */
  async checkPeers(): Promise<string[]> {
    await Promise.all(
      this.peers().map((node) =>
        this.send(node, { kind: 'ping' }).catch((error) =>
          logger.debug(`No answer from ${node.nodeId}:`, error)
        )
      )
    );
    return this.pruneDeadNodes();
  }

  /**
   * Forget nodes that have been silent for three heartbeats
   */
  pruneDeadNodes(): string[] {
    const oldest = Date.now() - this.config.heartbeatInterval * 3;
    const dead = this.peers()
      .filter((node) => node.lastHeartbeat < oldest)
      .map((node) => node.nodeId);
    for (const nodeId of dead) this.nodes.delete(nodeId);

    if (dead.length > 0) logger.warn(`Pruned dead nodes: ${dead.join(', ')}`);
    return dead;
  }

  private peers(): NodeInfo[] {
    return this.getNodes().filter((node) => node.nodeId !== this.config.nodeId);
  }

  private async send(node: NodeInfo, message: PeerMessage): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${node.nodeId} took too long to answer`)),
        this.config.taskTimeout
      );
    });
    try {
      const answer = await Promise.race([this.config.transport(node, message), timeout]);
      this.heartbeat(node.nodeId);
      return answer;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Answer a message from another node
   */
  async receive(message: PeerMessage): Promise<unknown> {
    switch (message.kind) {
      case 'ping':
        return { nodeId: this.config.nodeId };
      case 'sync':
        return { added: this.localAtomSpace.merge(message.atoms).length };
      case 'task':
        return performTask(message.task);
      default:
        throw new Error(`Unknown message: ${JSON.stringify(message)}`);
    }
  }

  // ─── Tasks ──────────────────────────────────────────────────

  /**
   * Create a distributed task
   */
  createTask(
    type: TaskType,
    atomSpaceSnapshot: string = this.localAtomSpace.serialize(),
    payload?: DistributedTask['payload']
  ): string {
    const taskId = `task_${this.nextTaskId++}`;
    this.tasks.set(taskId, { taskId, type, atomSpaceSnapshot, payload, status: 'pending' });
    logger.debug(`Created task ${taskId} of type ${type}`);
    return taskId;
  }

  /**
   * Assign task to the least busy node that can do it
   *
   * @param excluded nodes not to consider
   */
  assignTask(taskId: string, excluded: ReadonlySet<string> = new Set()): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    const [best] = this.getNodes()
      .filter((node) => node.capabilities.includes(task.type) && !excluded.has(node.nodeId))
      .sort((a, b) => a.load - b.load);
    if (!best) {
      logger.warn(`No suitable node for task ${taskId}`);
      return false;
    }

    task.assignedNode = best.nodeId;
    task.status = 'running';
    best.load++;
    logger.debug(`Assigned task ${taskId} to node ${best.nodeId}`);
    return true;
  }

  /**
   * Have a task done, moving it to another node whenever one fails
   *
   * @throws when no node could do it
   */
  async runTask(taskId: string): Promise<TaskResult> {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`There is no task ${taskId}`);

    const tried = new Set<string>();
    while (this.assignTask(taskId, tried)) {
      const node = this.nodes.get(task.assignedNode!)!;
      tried.add(node.nodeId);
      try {
        const { type, atomSpaceSnapshot, payload } = task;
        const work = { type, atomSpaceSnapshot, payload };
        const result =
          node.nodeId === this.config.nodeId
            ? performTask(work)
            : ((await this.send(node, { kind: 'task', task: work })) as TaskResult);
        this.completeTask(taskId, result);
        return result;
      } catch (error) {
        node.load = Math.max(0, node.load - 1);
        task.error = error instanceof Error ? error.message : String(error);
        logger.warn(`Task ${taskId} failed on ${node.nodeId}: ${task.error}`);
      }
    }

    task.status = 'failed';
    throw new Error(`Task ${taskId} failed: ${task.error ?? 'no node can do it'}`);
  }

  /**
   * Complete a task
   */
  completeTask(taskId: string, result: TaskResult): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    task.status = 'completed';
    task.result = result;
    task.error = undefined;

    const node = this.nodes.get(task.assignedNode ?? '');
    if (node) node.load = Math.max(0, node.load - 1);
    logger.debug(`Task ${taskId} completed`);
    return true;
  }

  // ─── Replication ────────────────────────────────────────────

  /**
   * Decide which nodes hold which atoms. The choice depends only on the atom and
   * the nodes, so it is stable, and it spreads atoms evenly.
   */
  replicateAtoms(atoms: Atom[]): Map<string, Atom[]> {
    const distribution = new Map<string, Atom[]>();
    const assign = (nodeId: string, atom: Atom) => {
      distribution.set(nodeId, [...(distribution.get(nodeId) ?? []), atom]);
    };

    const peers = this.peers().map((node) => node.nodeId);
    for (const atom of atoms) {
      assign(this.config.nodeId, atom);
      const ranked = peers
        .map((nodeId) => ({ nodeId, rank: hash(`${nodeId} ${atom.id}`) }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, this.config.replicationFactor - 1);
      for (const { nodeId } of ranked) assign(nodeId, atom);
    }
    return distribution;
  }

  /**
   * Send every atom to as many other nodes as the replication factor asks for
   *
   * @returns the ids of the nodes that now hold their share. The others could
   *          not be reached.
   */
  async synchronizeAtomSpace(): Promise<string[]> {
    const distribution = this.replicateAtoms(this.localAtomSpace.getAllAtoms());
    distribution.delete(this.config.nodeId);

    const outcomes = await Promise.all(
      [...distribution].map(async ([nodeId, atoms]) => {
        try {
          await this.send(this.nodes.get(nodeId)!, {
            kind: 'sync',
            atoms: this.localAtomSpace.serialize(atoms),
          });
          return [nodeId];
        } catch (error) {
          logger.warn(`Could not synchronize with ${nodeId}:`, error);
          return [];
        }
      })
    );
    return outcomes.flat();
  }

  // ─── Status ─────────────────────────────────────────────────

  /**
   * Get coordinator statistics
   */
  getStats(): {
    totalNodes: number;
    activeNodes: number;
    totalTasks: number;
    pendingTasks: number;
    runningTasks: number;
    completedTasks: number;
    failedTasks: number;
  } {
    const tasks = this.getTasks();
    const count = (status: DistributedTask['status']) =>
      tasks.filter((task) => task.status === status).length;
    const recent = Date.now() - this.config.heartbeatInterval * 3;

    return {
      totalNodes: this.nodes.size,
      activeNodes: 1 + this.peers().filter((node) => node.lastHeartbeat >= recent).length,
      totalTasks: tasks.length,
      pendingTasks: count('pending'),
      runningTasks: count('running'),
      completedTasks: count('completed'),
      failedTasks: count('failed'),
    };
  }

  /**
   * Get all registered nodes
   */
  getNodes(): NodeInfo[] {
    return [...this.nodes.values()];
  }

  /**
   * Get all tasks
   */
  getTasks(): DistributedTask[] {
    return [...this.tasks.values()];
  }
}

/** Do the work of a task in an AtomSpace of its own */
function performTask({
  type,
  atomSpaceSnapshot,
  payload,
}: Pick<DistributedTask, 'type' | 'atomSpaceSnapshot' | 'payload'>): TaskResult {
  const space = new AtomSpace();
  space.merge(atomSpaceSnapshot);

  switch (type) {
    case 'reasoning':
      new PLNEngine(space).forwardChain((payload as number | undefined) ?? DEFAULT_INFERENCES);
      return space.serialize();
    case 'learning':
      if (!payload) throw new Error('A learning task needs options for MOSES');
      return new MOSES(space).optimize(payload as OptimizeOptions);
    case 'pattern-matching':
      if (!payload) throw new Error('A pattern-matching task needs a pattern');
      return new PatternMatcher(space).findPattern(payload as Pattern);
  }
}

/** Posts messages as JSON to the root of each node */
export const httpTransport: PeerTransport = async (node, message) => {
  const response = await fetch(`http://${node.address}:${node.port}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!response.ok) {
    throw new Error(`${node.nodeId} answered ${response.status}: ${await response.text()}`);
  }
  return response.json();
};

/** 32-bit FNV-1a */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  }
  return value >>> 0;
}
