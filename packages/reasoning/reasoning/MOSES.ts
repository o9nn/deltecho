/**
 * MOSES - Meta-Optimizing Semantic Evolutionary Search
 *
 * MOSES learns programs from examples. It keeps several populations, called
 * demes, of boolean expressions, improves each by selection, crossover and
 * mutation, and lets good programs move between them. Programs are reduced to a
 * normal form, so that a population holds different ideas rather than different
 * spellings of one.
 */

import { Atom, AtomSpace } from '../atomspace/AtomSpace.js';
import { getLogger } from '../utils/logger.js';
import {
  complexity,
  evaluate,
  format,
  normalize,
  parse,
  replace,
  subexpressions,
  type Expression,
  type Inputs,
} from './expression.js';

const logger = getLogger('MOSES');

export interface ProgramCandidate {
  id: string;
  /** A boolean expression, such as `x AND NOT y` */
  program: string;
  fitness: number;
  complexity: number;
}

export type Program = ProgramCandidate;

export interface TestCase {
  inputs: Inputs;
  expected: unknown;
}

export interface Deme {
  id: string;
  population: ProgramCandidate[];
}

export interface MOSESConfig {
  populationSize: number;
  maxGenerations: number;
  /** Chance that an offspring is mutated */
  mutationRate: number;
  /** Chance that an offspring has two parents */
  crossoverRate: number;
  /** Share of a population that is carried over unchanged */
  elitismRate: number;
  /** Fitness that one unit of complexity costs when programs compete */
  complexityPenalty: number;
  /** Populations evolved side by side */
  demes: number;
  /** Source of randomness, from 0 up to 1. Provide one for repeatable runs. */
  random: () => number;
}

export interface OptimizeOptions {
  testCases: TestCase[];
  populationSize?: number;
  generations?: number;
  mutationRate?: number;
  /** Record the best fitness of each generation */
  trackProgress?: boolean;
}

export interface OptimizeResult {
  bestProgram: ProgramCandidate;
  /** Share of the test cases that the best program answers correctly */
  bestFitness: number;
  generations: number;
  fitnessHistory?: number[];
}

/** Scores a program from 0 (useless) to 1 (perfect) */
export type FitnessFunction = (program: ProgramCandidate) => number;

const TOURNAMENT_SIZE = 3;
const MAX_COMPLEXITY = 60;
const GENERATIONS_BETWEEN_MIGRATIONS = 5;

/**
 * MOSES - Evolutionary program learning at the kernel level
 */
export class MOSES {
  private atomSpace: AtomSpace;
  private config: MOSESConfig;
  private population: ProgramCandidate[] = [];
  private generation = 0;
  private nextId = 1;
  private variables = ['x', 'y'];
  /** Parsing dominates evaluation, and good programs are evaluated repeatedly */
  private parsed: Map<string, Expression> = new Map();

  constructor(atomSpace: AtomSpace, config: Partial<MOSESConfig> = {}) {
    this.atomSpace = atomSpace;
    this.config = {
      populationSize: 100,
      maxGenerations: 50,
      mutationRate: 0.3,
      crossoverRate: 0.7,
      elitismRate: 0.1,
      complexityPenalty: 0.001,
      demes: 3,
      random: Math.random,
      ...config,
    };
  }

  // ─── Learning ───────────────────────────────────────────────

  /**
   * Learn a program that gives the expected answers
   */
  optimize(options: OptimizeOptions): OptimizeResult {
    const { testCases, trackProgress } = options;
    if (testCases.length === 0) {
      throw new Error('MOSES needs at least one test case to learn from');
    }
    this.variables = [...new Set(testCases.flatMap(({ inputs }) => Object.keys(inputs)))];
    if (this.variables.length === 0) this.variables = ['x'];

    return this.search(
      (candidate) => this.evaluateFitness(candidate, testCases),
      {
        populationSize: options.populationSize ?? this.config.populationSize,
        maxGenerations: options.generations ?? this.config.maxGenerations,
        mutationRate: options.mutationRate ?? this.config.mutationRate,
      },
      trackProgress
    );
  }

  /**
   * Learn a program that scores well by any measure
   *
   * @param variables names the programs may refer to
   */
  run(fitness: FitnessFunction, variables: string[] = this.variables): ProgramCandidate {
    this.variables = variables;
    return this.search(fitness, this.config).bestProgram;
  }

  private search(
    fitness: FitnessFunction,
    settings: Pick<MOSESConfig, 'populationSize' | 'maxGenerations' | 'mutationRate'>,
    trackProgress = false
  ): OptimizeResult {
    const history: number[] = [];
    const size = Math.max(2, Math.ceil(settings.populationSize / this.config.demes));
    let demes = this.createDemes(this.config.demes);
    for (const deme of demes) {
      deme.population = this.rank(this.generateInitialPopulation(size), fitness);
    }

    for (this.generation = 0; ; this.generation++) {
      this.population = demes.flatMap((deme) => deme.population).sort(this.byMerit);
      history.push(this.population[0].fitness);
      if (this.population[0].fitness >= 1 || this.generation >= settings.maxGenerations) break;

      if (this.generation > 0 && this.generation % GENERATIONS_BETWEEN_MIGRATIONS === 0) {
        this.migrate(demes, this.config.elitismRate);
      }
      demes = demes.map((deme) => ({
        ...deme,
        population: this.rank(this.nextGeneration(deme.population, size, settings), fitness),
      }));
    }

    const [bestProgram] = this.population;
    logger.debug(
      `Learned ${bestProgram.program} (fitness ${bestProgram.fitness.toFixed(3)}) in ${this.generation} generations`
    );
    return {
      bestProgram,
      bestFitness: bestProgram.fitness,
      generations: this.generation,
      ...(trackProgress && { fitnessHistory: history }),
    };
  }

  private nextGeneration(
    population: ProgramCandidate[],
    size: number,
    { mutationRate }: { mutationRate: number }
  ): ProgramCandidate[] {
    const elite = population.slice(0, Math.max(1, Math.floor(size * this.config.elitismRate)));
    const next = new Map(elite.map((candidate) => [candidate.program, candidate]));

    // A small space may not hold enough different programs to fill a population
    for (let attempt = 0; next.size < size && attempt < size * 4; attempt++) {
      const [parent, other] = this.selectParents(population, 2);
      const child = this.mutate(
        this.config.random() < this.config.crossoverRate ? this.crossover(parent, other) : parent,
        mutationRate
      );
      if (!next.has(child.program)) next.set(child.program, child);
    }
    return [...next.values()];
  }

  private rank(population: ProgramCandidate[], fitness: FitnessFunction): ProgramCandidate[] {
    return population
      .map((candidate) => ({ ...candidate, fitness: fitness(candidate) }))
      .sort(this.byMerit);
  }

  /** Best first: by fitness less the cost of complexity */
  private byMerit = (a: ProgramCandidate, b: ProgramCandidate): number =>
    this.adjustForComplexity(b.fitness, b.complexity) -
    this.adjustForComplexity(a.fitness, a.complexity);

  // ─── Fitness ────────────────────────────────────────────────

  /**
   * The share of test cases that a program answers correctly
   */
  evaluateFitness(candidate: ProgramCandidate, testCases: TestCase[]): number {
    if (testCases.length === 0) return 0;
    const expression = this.expressionOf(candidate);
    const correct = testCases.filter(
      ({ inputs, expected }) => evaluate(expression, inputs) === Boolean(expected)
    );
    return correct.length / testCases.length;
  }

  /**
   * Fitness less the cost of complexity, so that the simpler of two equally good
   * programs wins
   */
  adjustForComplexity(fitness: number, programComplexity: number): number {
    return Math.max(0, fitness - programComplexity * this.config.complexityPenalty);
  }

  computeComplexity(program: string): number {
    return complexity(parse(program));
  }

  /**
   * Reduce a program to its normal form. Programs that differ only in the order
   * or repetition of operands, or in how negation is written, become equal.
   */
  normalizeProgram(program: string): string {
    return format(normalize(parse(program)));
  }

  // ─── Variation ──────────────────────────────────────────────

  generateInitialPopulation(size: number): ProgramCandidate[] {
    return Array.from({ length: size }, () => this.candidate(this.randomExpression(3)));
  }

  /**
   * Put a random part of one parent in the place of a random part of the other
   */
  crossover(parent1: ProgramCandidate, parent2: ProgramCandidate): ProgramCandidate {
    const receiver = this.expressionOf(parent1);
    const child = replace(
      receiver,
      this.pick(subexpressions(receiver)),
      this.pick(subexpressions(this.expressionOf(parent2)))
    );
    return this.candidate(child);
  }

  /**
   * Copy a program, with the given chance of a random change
   */
  mutate(original: ProgramCandidate, rate: number = this.config.mutationRate): ProgramCandidate {
    const expression = this.expressionOf(original);
    if (this.config.random() >= rate) return this.candidate(expression);

    const target = this.pick(subexpressions(expression));
    const changes: Array<() => Expression> = [
      () => this.randomExpression(2),
      () => ({ op: 'NOT', args: [target] }),
      () => ({ op: this.pick(['AND', 'OR'] as const), args: [target, this.randomVariable()] }),
    ];
    if (target.op === 'AND' || target.op === 'OR') {
      const { op, args } = target;
      const dropped = this.pick(args);
      changes.push(
        () => ({ op: op === 'AND' ? 'OR' : 'AND', args }),
        () => ({ op, args: args.filter((arg) => arg !== dropped) })
      );
    }
    return this.candidate(replace(expression, target, this.pick(changes)()));
  }

  /**
   * Choose parents by tournament: the best of a few picked at random
   */
  selectParents(population: ProgramCandidate[], count: number): ProgramCandidate[] {
    if (population.length === 0) return [];
    return Array.from({ length: count }, () =>
      Array.from({ length: TOURNAMENT_SIZE }, () => this.pick(population)).reduce(
        (best, challenger) => (this.byMerit(challenger, best) < 0 ? challenger : best)
      )
    );
  }

  private randomExpression(depth: number): Expression {
    if (depth <= 0 || this.config.random() < 0.3) {
      const variable = this.randomVariable();
      return this.config.random() < 0.3 ? { op: 'NOT', args: [variable] } : variable;
    }
    return {
      op: this.pick(['AND', 'OR'] as const),
      args: [this.randomExpression(depth - 1), this.randomExpression(depth - 1)],
    };
  }

  private randomVariable(): Expression {
    return { op: 'VAR', name: this.pick(this.variables) };
  }

  private pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.config.random() * items.length)];
  }

  private expressionOf(candidate: ProgramCandidate): Expression {
    const known = this.parsed.get(candidate.program);
    if (known) return known;
    const expression = parse(candidate.program);
    if (this.parsed.size > 10_000) this.parsed.clear();
    this.parsed.set(candidate.program, expression);
    return expression;
  }

  private candidate(expression: Expression): ProgramCandidate {
    let reduced = normalize(expression);
    // Recombination tends to grow programs without improving them
    if (complexity(reduced) > MAX_COMPLEXITY) {
      reduced = this.pick(
        subexpressions(reduced).filter((part) => complexity(part) <= MAX_COMPLEXITY)
      );
    }
    return {
      id: `prog_${this.nextId++}`,
      program: format(reduced),
      fitness: 0,
      complexity: complexity(reduced),
    };
  }

  // ─── Demes ──────────────────────────────────────────────────

  createDemes(count: number): Deme[] {
    return Array.from({ length: count }, (_, i) => ({ id: `deme_${i + 1}`, population: [] }));
  }

  /**
   * Copy the best programs of each deme into the next, replacing its worst.
   * Population sizes do not change.
   *
   * @param rate share of each population that is copied
   */
  migrate(demes: Deme[], rate: number): void {
    if (demes.length < 2) return;

    const migrants = demes.map(({ population }) =>
      [...population].sort(this.byMerit).slice(0, Math.ceil(population.length * rate))
    );
    demes.forEach((deme, i) => {
      const arriving = migrants[(i + demes.length - 1) % demes.length].slice(
        0,
        deme.population.length
      );
      const staying = [...deme.population]
        .sort(this.byMerit)
        .slice(0, deme.population.length - arriving.length);
      deme.population = [...staying, ...arriving].sort(this.byMerit);
    });
  }

  // ─── Results ────────────────────────────────────────────────

  /**
   * The best programs of the last run, best first
   */
  getBestPrograms(count: number): ProgramCandidate[] {
    return this.population.slice(0, count);
  }

  /**
   * Record a program in the AtomSpace, so that other processes can reason about it
   *
   * @param name what the program computes
   * @returns a link from the name to the program, as true as the program is fit
   */
  store(name: string, candidate: ProgramCandidate): Atom {
    return this.atomSpace.addLink(
      'ExecutionLink',
      [
        this.atomSpace.addNode('PredicateNode', name).id,
        this.toAtom(this.expressionOf(candidate)).id,
      ],
      { strength: candidate.fitness }
    );
  }

  private toAtom(expression: Expression): Atom {
    switch (expression.op) {
      case 'VAR':
        return this.atomSpace.addNode('VariableNode', expression.name);
      case 'CONST':
        return this.atomSpace.addNode('ConceptNode', format(expression));
      default:
        return this.atomSpace.addLink('ListLink', [
          this.atomSpace.addNode('PredicateNode', expression.op).id,
          ...(expression.args as Expression[]).map((arg) => this.toAtom(arg).id),
        ]);
    }
  }

  /**
   * Get evolution statistics
   */
  getStats(): {
    generation: number;
    populationSize: number;
    avgFitness: number;
    bestFitness: number;
  } {
    const size = this.population.length;
    return {
      generation: this.generation,
      populationSize: size,
      avgFitness: size ? this.population.reduce((sum, p) => sum + p.fitness, 0) / size : 0,
      bestFitness: this.population[0]?.fitness ?? 0,
    };
  }
}
