/**
 * The launcher's calculator: arithmetic typed where an application's name
 * would be. A small recursive-descent parser over its own tokens; nothing typed
 * is ever run as code.
 *
 *   1920*1080/2   2^10   sqrt(2)   15% of 240   (3 + 4) × 2   1e3 mod 7
 */

type Token =
  | { kind: "number"; value: number }
  | { kind: "name"; value: string }
  | { kind: "operator"; value: "+" | "-" | "*" | "/" | "^" | "%" | "(" | ")" | "," | "!" };

const constants: Readonly<Record<string, number>> = { pi: Math.PI, tau: 2 * Math.PI, e: Math.E };

const degrees = Math.PI / 180;
const functions: Readonly<Record<string, (...values: number[]) => number>> = {
  sqrt: (x) => Math.sqrt(x),
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  ln: (x) => Math.log(x),
  log: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  exp: (x) => Math.exp(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  deg: (x) => x / degrees,
  rad: (x) => x * degrees,
  min: (...values) => Math.min(...values),
  max: (...values) => Math.max(...values),
};
/** How many values each function takes, where it is not exactly one. */
const anyNumber = new Set(["min", "max"]);

const symbols: Readonly<Record<string, Token & { kind: "operator" }>> = {
  "+": { kind: "operator", value: "+" },
  "-": { kind: "operator", value: "-" },
  "−": { kind: "operator", value: "-" },
  "*": { kind: "operator", value: "*" },
  "×": { kind: "operator", value: "*" },
  "·": { kind: "operator", value: "*" },
  "/": { kind: "operator", value: "/" },
  "÷": { kind: "operator", value: "/" },
  "^": { kind: "operator", value: "^" },
  "%": { kind: "operator", value: "%" },
  "(": { kind: "operator", value: "(" },
  ")": { kind: "operator", value: ")" },
  ",": { kind: "operator", value: "," },
  "!": { kind: "operator", value: "!" },
};

const numberAt = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i;
const nameAt = /^[a-zπ][a-z0-9]*/i;
const timesAt = /^x\s*[\d.(]/i;

function tokens(text: string): Token[] | null {
  const found: Token[] = [];
  let rest = text;
  while ((rest = rest.trimStart()) !== "") {
    if (rest.startsWith("**")) {
      found.push({ kind: "operator", value: "^" });
      rest = rest.slice(2);
      continue;
    }
    const symbol = symbols[rest[0]!];
    if (symbol) {
      found.push(symbol);
      rest = rest.slice(1);
      continue;
    }
    // "1920x1080": an x between two values multiplies.
    const last = found.at(-1);
    const afterValue = last?.kind === "number" || (last?.kind === "operator" && last.value === ")");
    if (afterValue && timesAt.test(rest)) {
      found.push({ kind: "operator", value: "*" });
      rest = rest.slice(1);
      continue;
    }
    const number = numberAt.exec(rest);
    if (number) {
      found.push({ kind: "number", value: Number(number[0]) });
      rest = rest.slice(number[0].length);
      continue;
    }
    const name = nameAt.exec(rest);
    if (!name) return null;
    found.push({ kind: "name", value: name[0].toLowerCase() });
    rest = rest.slice(name[0].length);
  }
  return found;
}

class Parser {
  private at = 0;
  /** Whether anything was computed: a number alone is not a calculation. */
  computed = false;

  constructor(private readonly list: readonly Token[]) {}

  get done(): boolean {
    return this.at >= this.list.length;
  }

  private peek(offset = 0): Token | undefined {
    return this.list[this.at + offset];
  }

  private isOperator(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token?.kind === "operator" && token.value === value;
  }

  private isName(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token?.kind === "name" && token.value === value;
  }

  private take(value: string): boolean {
    if (!this.isOperator(value)) return false;
    this.at++;
    return true;
  }

  /** Whether the token OFFSET ahead could begin a value. */
  private startsValue(offset: number): boolean {
    const token = this.peek(offset);
    if (!token) return false;
    if (token.kind === "operator") return token.value === "(";
    return token.kind === "number" || token.value in constants || token.value in functions || token.value === "π";
  }

  /** Whether the term that began at START was a bare percentage, as "15%" is. */
  private wasPercent(start: number): boolean {
    return this.at === start + 2 && this.isOperator("%", -1) && this.list[start]?.kind === "number";
  }

  /**
   * Sums and differences. "200 + 15%" adds fifteen percent of 200, as a pocket
   * calculator does; between percentages, "3% + 2%", it is a plain sum.
   */
  sum(): number {
    let start = this.at;
    let value = this.product();
    let plain = !this.wasPercent(start);
    for (;;) {
      const sign = this.take("+") ? 1 : this.take("-") ? -1 : 0;
      if (sign === 0) return value;
      start = this.at;
      const term = this.product();
      value += sign * (plain && this.wasPercent(start) ? value * term : term);
      plain = true;
      this.computed = true;
    }
  }

  private product(): number {
    let value = this.unary();
    for (;;) {
      if (this.take("*") || this.isOf()) {
        value *= this.unary();
      } else if (this.take("/")) {
        value /= this.unary();
      } else if ((this.isOperator("%") && this.startsValue(1) && ++this.at) || (this.isName("mod") && ++this.at)) {
        const divisor = this.unary();
        value = value - divisor * Math.floor(value / divisor);
      } else {
        return value;
      }
      this.computed = true;
    }
  }

  /** "of", as in "15% of 240": a product. */
  private isOf(): boolean {
    if (!this.isName("of")) return false;
    this.at++;
    return true;
  }

  private unary(): number {
    if (this.take("-")) return -this.unary();
    if (this.take("+")) return this.unary();
    return this.power();
  }

  /** Powers bind tighter than a sign in front and group to the right: -2^2 is -4, 2^3^2 is 512. */
  private power(): number {
    const base = this.postfix();
    if (!this.take("^")) return base;
    this.computed = true;
    return Math.pow(base, this.unary());
  }

  private postfix(): number {
    let value = this.primary();
    for (;;) {
      // A percent sign before a value is the remainder operator instead.
      if (this.isOperator("%") && !this.startsValue(1)) {
        this.at++;
        value /= 100;
      } else if (this.take("!")) {
        value = factorial(value);
      } else {
        return value;
      }
      this.computed = true;
    }
  }

  private primary(): number {
    const token = this.peek();
    if (!token) throw new SyntaxError("incomplete");
    this.at++;
    if (token.kind === "number") return token.value;
    if (token.kind === "operator") {
      if (token.value !== "(") throw new SyntaxError("unexpected");
      const value = this.sum();
      if (!this.take(")")) throw new SyntaxError("unclosed");
      return value;
    }
    if (token.value === "π") return Math.PI;
    const call = functions[token.value];
    if (call && this.take("(")) {
      const values = [this.sum()];
      while (this.take(",")) values.push(this.sum());
      if (!this.take(")")) throw new SyntaxError("unclosed");
      if (values.length !== 1 && !anyNumber.has(token.value)) throw new SyntaxError("arguments");
      this.computed = true;
      return call(...values);
    }
    const constant = constants[token.value];
    if (constant === undefined) throw new SyntaxError("unknown");
    return constant;
  }
}

function factorial(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 170) return NaN;
  let product = 1;
  for (let factor = 2; factor <= value; factor++) product *= factor;
  return product;
}

/**
 * The value of TEXT if it is a calculation with a finite result, else null:
 * a number alone, a name, or anything that does not parse is not one.
 */
export function calculate(text: string): number | null {
  const list = tokens(text);
  if (!list || list.length < 2) return null;
  const parser = new Parser(list);
  try {
    const value = parser.sum();
    return parser.done && parser.computed && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** A result as it is copied: plain digits, without the noise of binary fractions (0.1 + 0.2 is 0.3). */
export function plainNumber(value: number): string {
  const rounded = Number(value.toPrecision(12));
  if (Object.is(rounded, -0)) return "0";
  const magnitude = Math.abs(rounded);
  if (magnitude !== 0 && (magnitude >= 1e15 || magnitude < 1e-7)) return rounded.toExponential().replace("e+", "e");
  return String(rounded);
}

/** A result as it is shown: the same digits, grouped in thousands. */
export function shownNumber(value: number): string {
  const plain = plainNumber(value);
  if (plain.includes("e")) return plain;
  const [whole, fraction] = plain.split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}
