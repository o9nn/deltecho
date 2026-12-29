/**
 * Boolean expressions - the programs that MOSES evolves
 *
 * Written as in `(x AND y) OR NOT z`. NOT binds tightest, then AND, then OR.
 */

export type Expression =
  | { op: 'VAR'; name: string }
  | { op: 'CONST'; value: boolean }
  | { op: 'NOT'; args: [Expression] }
  | { op: 'AND' | 'OR'; args: Expression[] };

export type Inputs = Record<string, unknown>;

/** @throws if the text is not an expression */
export function parse(text: string): Expression {
  const tokens = text.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;

  const operator = () => tokens[position]?.toUpperCase();
  const chain = (op: 'AND' | 'OR', operand: () => Expression): Expression => {
    const args = [operand()];
    while (operator() === op) {
      position++;
      args.push(operand());
    }
    return args.length === 1 ? args[0] : { op, args };
  };
  const disjunction = (): Expression => chain('OR', conjunction);
  const conjunction = (): Expression => chain('AND', factor);
  const factor = (): Expression => {
    const token = tokens[position++];
    if (token === undefined) throw new Error(`Unexpected end of "${text}"`);
    if (token === '(') {
      const inner = disjunction();
      if (tokens[position++] !== ')') throw new Error(`Missing ) in "${text}"`);
      return inner;
    }
    switch (token.toUpperCase()) {
      case 'NOT':
        return { op: 'NOT', args: [factor()] };
      case 'TRUE':
      case 'FALSE':
        return { op: 'CONST', value: token.toUpperCase() === 'TRUE' };
      case 'AND':
      case 'OR':
      case ')':
        throw new Error(`Unexpected ${token} in "${text}"`);
      default:
        return { op: 'VAR', name: token };
    }
  };

  const expression = disjunction();
  if (position < tokens.length) throw new Error(`Unexpected ${tokens[position]} in "${text}"`);
  return expression;
}

export function format(expression: Expression): string {
  switch (expression.op) {
    case 'VAR':
      return expression.name;
    case 'CONST':
      return expression.value ? 'TRUE' : 'FALSE';
    case 'NOT':
      return `NOT ${operand(expression.args[0])}`;
    default:
      return expression.args.map(operand).join(` ${expression.op} `);
  }
}

function operand(expression: Expression): string {
  const text = format(expression);
  return expression.op === 'AND' || expression.op === 'OR' ? `(${text})` : text;
}

/** A variable without an input counts as false */
export function evaluate(expression: Expression, inputs: Inputs): boolean {
  switch (expression.op) {
    case 'VAR':
      return Boolean(inputs[expression.name]);
    case 'CONST':
      return expression.value;
    case 'NOT':
      return !evaluate(expression.args[0], inputs);
    case 'AND':
      return expression.args.every((arg) => evaluate(arg, inputs));
    case 'OR':
      return expression.args.some((arg) => evaluate(arg, inputs));
  }
}

/** The number of variables, constants and operators */
export function complexity(expression: Expression): number {
  return 'args' in expression
    ? 1 + (expression.args as Expression[]).reduce((sum, arg) => sum + complexity(arg), 0)
    : 1;
}

/** Every part of an expression, itself first */
export function subexpressions(expression: Expression): Expression[] {
  return 'args' in expression
    ? [expression, ...(expression.args as Expression[]).flatMap(subexpressions)]
    : [expression];
}

/** Copy an expression with one of its parts, found by identity, replaced */
export function replace(
  expression: Expression,
  target: Expression,
  replacement: Expression
): Expression {
  if (expression === target) return replacement;
  if (!('args' in expression)) return expression;
  const args = (expression.args as Expression[]).map((arg) => replace(arg, target, replacement));
  return { ...expression, args } as Expression;
}

/**
 * Reduce an expression to a form in which many equivalent expressions are equal:
 * NOT only in front of variables, no nested or repeated operands, no constants
 * inside, and operands in alphabetical order. Never makes it more complex than
 * pushing NOT inwards requires.
 */
export function normalize(expression: Expression): Expression {
  if (expression.op === 'VAR' || expression.op === 'CONST') return expression;

  if (expression.op === 'NOT') {
    const [inner] = expression.args;
    switch (inner.op) {
      case 'VAR':
        return expression;
      case 'CONST':
        return { op: 'CONST', value: !inner.value };
      case 'NOT':
        return normalize(inner.args[0]);
      default:
        return normalize({
          op: inner.op === 'AND' ? 'OR' : 'AND',
          args: inner.args.map((arg) => ({ op: 'NOT', args: [arg] })),
        });
    }
  }

  const { op } = expression;
  // TRUE decides an OR and changes nothing in an AND. For FALSE it is the reverse.
  const decisive = op === 'OR';
  const operands = new Map<string, Expression>();
  for (const arg of expression.args.map(normalize)) {
    for (const part of arg.op === op ? arg.args : [arg]) {
      if (part.op === 'CONST') {
        if (part.value === decisive) return part;
      } else {
        operands.set(format(part), part);
      }
    }
  }
  if ([...operands.keys()].some((text) => operands.has(`NOT ${text}`))) {
    return { op: 'CONST', value: decisive };
  }

  const args = [...operands].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, arg]) => arg);
  if (args.length === 0) return { op: 'CONST', value: !decisive };
  return args.length === 1 ? args[0] : { op, args };
}
