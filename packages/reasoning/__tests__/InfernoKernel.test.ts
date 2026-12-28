import { afterEach, describe, expect, it } from '@jest/globals';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { AtomSpace } from '../atomspace/AtomSpace.js';
import { createAGIKernel, DistributedCoordinator } from '../index.js';
import { AttentionAllocation } from '../reasoning/AttentionAllocation.js';

const concept = (space: AtomSpace, name: string) => space.addNode('ConceptNode', name).id;

describe('InfernoKernel', () => {
  it('thinks: reasons, attends, acts and learns in one cycle', async () => {
    const kernel = await createAGIKernel();
    const { atomSpace } = kernel;
    const [cat, mammal, animal] = ['cat', 'mammal', 'animal'].map((n) => concept(atomSpace, n));
    atomSpace.addLink('InheritanceLink', [cat, mammal]);
    atomSpace.addLink('InheritanceLink', [mammal, animal]);
    kernel.psi.addRule({
      id: 'look around',
      context: () => true,
      action: () => kernel.psi.updateDemand('certainty', { currentValue: 0.8 }),
      goal: 'certainty',
      weight: 1,
    });
    kernel.learn('both', {
      testCases: [
        { inputs: { a: true, b: true }, expected: true },
        { inputs: { a: true, b: false }, expected: false },
        { inputs: { a: false, b: true }, expected: false },
      ],
    });

    const cycle = await kernel.executeReasoningCycle();
    const conclusion = atomSpace.findLink('InheritanceLink', [cat, animal]);
    expect(cycle.inferred).toContain(conclusion);
    expect(conclusion!.attentionValue.sti).toBeGreaterThan(0);
    expect(cycle.acted).toBe('look around');
    expect(cycle.learned.both.bestFitness).toBe(1);
    expect(kernel.patterns.findPattern({ type: 'ExecutionLink' })).toHaveLength(1);
    expect(kernel.getStats()).toMatchObject({
      activeProcesses: 4,
      reasoningCycles: 1,
      totalAtoms: atomSpace.getSize(),
    });

    await kernel.shutdown();
    await expect(kernel.executeReasoningCycle()).rejects.toThrow('booted');
  });

  it('schedules processes, and lets one fail without stopping the rest', async () => {
    const kernel = await createAGIKernel({ maxThreads: 4 });
    expect(() => kernel.createCognitiveProcess('learning')).toThrow('4 processes');
    kernel.psi.addRule({
      id: 'break',
      context: () => true,
      action: () => {
        throw new Error('broken');
      },
      goal: 'certainty',
      weight: 1,
    });
    const reasoning = kernel.listProcesses().find((process) => process.type === 'reasoning')!;
    const [a, b, c] = ['a', 'b', 'c'].map((name) => concept(kernel.atomSpace, name));
    kernel.atomSpace.addLink('ImplicationLink', [a, b]);
    kernel.atomSpace.addLink('ImplicationLink', [b, c]);

    kernel.setSleeping(reasoning.pid, true);
    expect((await kernel.executeReasoningCycle()).inferred).toEqual([]);
    kernel.setSleeping(reasoning.pid, false);
    expect((await kernel.executeReasoningCycle()).inferred).toHaveLength(1);
  });

  it('forgets what matters least when memory is full', async () => {
    const kernel = await createAGIKernel({ maxAtoms: 2 });
    const [dull, , bright] = ['dull', 'grey', 'bright'].map((n) => concept(kernel.atomSpace, n));
    kernel.attention.stimulate(bright, 100);
    await kernel.executeReasoningCycle();
    expect(kernel.atomSpace.getSize()).toBe(2);
    expect(kernel.atomSpace.getAtom(bright)).toBeDefined();
    expect(kernel.atomSpace.getAtom(dull)).toBeUndefined();
  });
});

describe('AttentionAllocation', () => {
  it('moves attention to neighbours without creating any', () => {
    const space = new AtomSpace();
    const [a, b] = ['a', 'b'].map((name) => concept(space, name));
    const link = space.addLink('InheritanceLink', [a, b]);
    const attention = new AttentionAllocation(space, { forgettingRate: 0 });
    attention.stimulate(a, 100);
    const total = () => space.getAllAtoms().reduce((sum, atom) => sum + atom.attentionValue.sti, 0);
    for (let i = 0; i < 20; i++) attention.updateAttention();
    expect(total()).toBeCloseTo(100);
    expect(space.getAtom(b)!.attentionValue.sti).toBeGreaterThan(0);
    expect(link.attentionValue.sti).toBeGreaterThan(0);
  });
});

describe('DistributedCoordinator', () => {
  const servers: http.Server[] = [];
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  /** Put a coordinator behind HTTP, as a deployment would */
  async function serve(coordinator: DistributedCoordinator): Promise<string> {
    const server = http.createServer((request, response) => {
      let body = '';
      request.on('data', (data) => (body += data));
      request.on('end', async () => {
        response.end(JSON.stringify(await coordinator.receive(JSON.parse(body))));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it('shares knowledge with another kernel over HTTP', async () => {
    const [here, there] = [new AtomSpace(), new AtomSpace()];
    concept(there, 'unrelated'); // so that ids differ between the two
    const peer = await serve(new DistributedCoordinator(there));
    const coordinator = new DistributedCoordinator(here);
    coordinator.registerPeer(peer);

    here.addLink('InheritanceLink', [concept(here, 'cat'), concept(here, 'mammal')], {
      strength: 0.9,
    });
    expect(await coordinator.synchronizeAtomSpace()).toEqual([peer]);
    expect(
      there.findLink('InheritanceLink', [concept(there, 'cat'), concept(there, 'mammal')])
        ?.truthValue.strength
    ).toBe(0.9);
  });

  it('has work done elsewhere, and falls back when a node fails', async () => {
    const space = new AtomSpace();
    const [a, b, c] = ['a', 'b', 'c'].map((name) => concept(space, name));
    space.addLink('ImplicationLink', [a, b]);
    space.addLink('ImplicationLink', [b, c]);

    const coordinator = new DistributedCoordinator(space, { nodeId: 'me' });
    coordinator.getNodes()[0].load = 5; // too busy to do it here
    coordinator.registerPeer('127.0.0.1:1'); // nobody listens there
    const peer = await serve(new DistributedCoordinator(new AtomSpace()));
    coordinator.registerPeer(peer);

    const taskId = coordinator.createTask('reasoning');
    space.merge((await coordinator.runTask(taskId)) as string);
    expect(space.findLink('ImplicationLink', [a, c])).toBeDefined();
    expect(coordinator.getTasks()[0]).toMatchObject({ status: 'completed', assignedNode: peer });
    expect(coordinator.getNodes().map((node) => node.load)).toEqual([5, 0, 0]);
  });

  it('forgets nodes that stay silent', async () => {
    const coordinator = new DistributedCoordinator(new AtomSpace(), { heartbeatInterval: -1 });
    coordinator.registerPeer('127.0.0.1:1');
    expect(await coordinator.checkPeers()).toEqual(['127.0.0.1:1']);
    expect(coordinator.getStats().totalNodes).toBe(1);
  });
});
