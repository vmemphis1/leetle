import type { CompiledLanguage, Language, Puzzle, RunnerResponse } from '../types';

type Shape = { base: 'int' | 'long' | 'double' | 'bool' | 'string'; depth: number };

// Old feed entries have TypeScript signatures but no LeetCode type metadata.
// Inspect all five cases so an empty first array doesn't erase the element type.
function shape(values: unknown[], hint: string, float = false): Shape {
  let depth = 0;
  while (values.some(Array.isArray)) {
    depth++;
    values = values.flat();
  }
  depth = Math.max(depth, hint.match(/\[\]|Array</g)?.length ?? 0);
  if (typeof values[0] === 'string' || hint.includes('string')) return { depth, base: 'string' };
  if (typeof values[0] === 'boolean' || hint.includes('boolean')) return { depth, base: 'bool' };
  const base = float || values.some(v => !Number.isInteger(v)) ? 'double'
    : values.some(v => Number(v) > 2147483647 || Number(v) < -2147483648) ? 'long' : 'int';
  return { base, depth };
}

function signature(puzzle: Puzzle) {
  const match = puzzle.starterCode.typescript.match(/\(([^)]*)\)\s*:\s*([^{]+)/);
  const params = match?.[1].split(',') ?? [];
  const args = puzzle.tests[0].input.map((_, i) => {
    const [raw, hint = ''] = params[i]?.split(':') ?? [];
    const name = raw?.trim();
    return {
      name: name && /^[a-zA-Z_]\w*$/.test(name) ? name : 'arg' + i,
      ...shape(puzzle.tests.map(t => t.input[i]), hint),
    };
  });
  return { args, result: shape(puzzle.tests.map(t => t.expected), match?.[2] ?? '', puzzle.compareMode === 'float') };
}

function typeName(lang: CompiledLanguage, { base, depth }: Shape): string {
  const scalar = base === 'string' ? { c: 'char*', cpp: 'string', java: 'String' }[lang]
    : base === 'bool' && lang === 'java' ? 'boolean'
    : base === 'long' && lang !== 'java' ? 'long long' : base;
  if (lang === 'cpp') return 'vector<'.repeat(depth) + scalar + '>'.repeat(depth);
  return scalar + (lang === 'c' ? '*' : '[]').repeat(depth);
}

const headers = {
  c: '#include <stdbool.h>\n#include <stdlib.h>\n#include <string.h>\n#include <stdio.h>\n#include <math.h>\n#include <limits.h>',
  cpp: ['vector','string','algorithm','iostream','unordered_map','unordered_set','map','set','queue','stack','numeric','cmath','climits','iomanip']
    .map(h => '#include <' + h + '>').join('\n'),
  java: 'import java.util.*;',
};

export function starterFor(puzzle: Puzzle, lang: Language): string {
  if (lang !== 'c' && lang !== 'cpp' && lang !== 'java') return puzzle.starterCode[lang];
  const { args, result } = signature(puzzle);
  const params = args.flatMap(arg => {
    const parts = [typeName(lang, arg) + (lang === 'cpp' && arg.depth ? '& ' : ' ') + arg.name];
    if (lang === 'c' && arg.depth) parts.push('int ' + arg.name + 'Size');
    if (lang === 'c' && arg.depth > 1) parts.push('int* ' + arg.name + 'ColSize');
    return parts;
  });
  if (lang === 'c' && result.depth) params.push('int* returnSize');
  if (lang === 'c' && result.depth > 1) params.push('int** returnColumnSizes');
  const method = typeName(lang, result) + ' ' + puzzle.functionName + '(' + params.join(', ') + ')';
  const prefix = lang === 'cpp'
    ? '// Common STL headers are included.\nusing namespace std;\n\n'
    : headers[lang] + '\n\n';
  if (lang === 'c') {
    const note = result.depth ? '    // Set *returnSize' + (result.depth > 1 ? ' and *returnColumnSizes' : '') + ' before returning.\n' : '';
    return prefix + method + ' {\n' + note + '    // Your code here\n}\n';
  }
  const access = lang === 'java' ? '    public ' : 'public:\n    ';
  return prefix + 'class Solution {\n' + access + method + ' {\n        // Your code here\n    }\n}' + (lang === 'cpp' ? ';' : '') + '\n';
}

function literal(lang: CompiledLanguage, value: unknown, type: Shape): string {
  if (Array.isArray(value)) {
    const items = value.map(v => literal(lang, v, { ...type, depth: type.depth - 1 }));
    const prefix = lang === 'c' ? '(' + typeName(lang, { ...type, depth: type.depth - 1 }) + '[])' : '';
    return prefix + '{' + (items.join(',') || (lang === 'c' ? '0' : '')) + '}';
  }
  if (typeof value === 'string') {
    if (lang === 'c') return '(char[]){' + [...new Int8Array(new TextEncoder().encode(value).buffer), 0].join(',') + '}';
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') return String(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Unsupported puzzle input');
  return String(value) + (type.base === 'long' ? lang === 'java' ? 'L' : 'LL' : '');
}

// Encode strings as arrays of character codes to keep arbitrary quotes, newlines
// and debug output separate from the JSON test result.
function writer(lang: CompiledLanguage, type: Shape, expr = 'answer', level = 0): string {
  const java = lang === 'java';
  const print = (value: string) => java ? 'System.out.print(' + value + ');'
    : lang === 'cpp' ? 'cout << (' + value + ');' : 'printf("%s", ' + value + ');';
  if (type.depth || type.base === 'string') {
    const i = 'i' + level;
    const length = lang === 'c' ? !type.depth ? 'strlen(' + expr + ')' : level ? 'widths[i0]' : 'count'
      : expr + (java ? type.depth ? '.length' : '.length()' : '.size()');
    const item = type.depth ? writer(lang, { ...type, depth: type.depth - 1 }, expr + '[' + i + ']', level + 1)
      : java ? print('(int)' + expr + '.charAt(' + i + ')')
      : 'printf("%u", (unsigned)(unsigned char)' + expr + '[' + i + ']);';
    return print('"["') + `for(int ${i}=0;${i}<${length};++${i}){if(${i}>0)` +
      print('","') + item + '}' + print('"]"');
  }
  if (type.base === 'bool') return print(expr + ' ? "true" : "false"');
  if (lang !== 'c') return print(expr);
  return type.base === 'double' ? 'printf("%.17g",' + expr + ');' : 'printf("%lld",(long long)' + expr + ');';
}

const marker = '__LEETLE_RESULT__';
export function buildProgram(puzzle: Puzzle, lang: CompiledLanguage, code: string) {
  const { args, result } = signature(puzzle);
  if (lang === 'c' && [result, ...args].some(t => t.depth > 2)) throw new Error('C supports up to two array dimensions.');
  const java = lang === 'java';
  const cases = puzzle.tests.map(test => {
    const decl: string[] = [];
    const params: string[] = [];
    args.forEach((arg, i) => {
      const name = 'input' + i;
      const value = test.input[i];
      decl.push(typeName(lang, arg) + ' ' + name + '=' + literal(lang, value, arg) + ';');
      params.push(name);
      if (lang === 'c' && Array.isArray(value)) {
        params.push(String(value.length));
        if (arg.depth > 1) params.push('(int[]){' + (value.map(row => row.length).join(',') || '0') + '}');
      }
    });
    if (lang === 'c' && result.depth) {
      decl.push('int count=0;');
      params.push('&count');
      if (result.depth > 1) {
        decl.push('int *widths=NULL;');
        params.push('&widths');
      }
    }
    const call = (java ? 'new Solution().' : lang === 'cpp' ? 'Solution().' : '') + puzzle.functionName;
    decl.push(typeName(lang, result) + ' answer=' + call + '(' + params.join(',') + ');');
    const start = java ? 'System.out.print' : 'printf';
    return '{\n' + decl.join('\n') + '\n' + start + '("\\n' + marker + '");' +
      writer(lang, result) + start + '("\\n");\n}';
  });
  const main = java ? 'public class Main { public static void main(String[] args) {'
    : lang === 'cpp' ? 'using namespace std;\nint main(){ cout << setprecision(17);' : 'int main(void){';
  // Keep compiler diagnostics aligned with the editable starter.
  const preamble = java ? '' : headers[lang] + '\n#line 1\n';
  return preamble + code + '\n' + main + '\n' + cases.join('\n') + (java ? '\n}}' : '\nreturn 0;}');
}

export function parseOutput(puzzle: Puzzle, lang: CompiledLanguage, stdout: string, totalMs: number): RunnerResponse {
  const { result } = signature(puzzle);
  function decode(value: unknown, depth: number): unknown {
    if (result.base !== 'string') return value;
    if (!Array.isArray(value)) throw new Error('Invalid string result');
    if (depth) return value.map(item => decode(item, depth - 1));
    return lang === 'java' ? value.map(n => String.fromCharCode(n)).join('') : new TextDecoder().decode(Uint8Array.from(value));
  }
  const executions: RunnerResponse['executions'] = [];
  let logs: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith(marker)) {
      if (line && logs.length < 50) logs.push(line.slice(0, 1000));
      continue;
    }
    const test = puzzle.tests[executions.length];
    if (!test) throw new Error('Unexpected result count');
    const output = decode(JSON.parse(line.slice(marker.length)), result.depth);
    executions.push({ testId: test.id, ok: true, output, logs, elapsedMs: totalMs / puzzle.tests.length });
    logs = [];
  }
  if (executions.length !== puzzle.tests.length) throw new Error('Program ended before completing all tests.');
  return { executions, totalMs };
}

export async function runCompiled(puzzle: Puzzle, lang: CompiledLanguage, code: string): Promise<RunnerResponse> {
  let worker: Worker | undefined;
  let timer: number | undefined;
  try {
    const source = buildProgram(puzzle, lang, code);
    const runtime = new Worker(lang === 'java' ? '/compilers/java/worker-java.js' : '/clang-worker.js');
    worker = runtime;
    const result = await new Promise<{ stdout: string; runMs?: number }>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('Compiler download timed out. Check your connection.')), 90000);
      runtime.onerror = event => reject(new Error(event.message || 'Unable to start compiler.'));
      runtime.onmessage = ({ data }) => {
        if (data.type === 'initialized') {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => reject(new Error('Compilation or execution timed out. Check for infinite loops.')), 20000);
          runtime.postMessage({ cmd: 'run', source });
        } else if (data.type === 'result' || data.type === 'init-error') {
          if (data.ok) resolve(data);
          else reject(new Error(data.error || data.stderr || 'Compilation or execution failed.'));
        }
      };
      runtime.postMessage({ cmd: 'init', language: lang, baseUrl: new URL('/compilers/java/teavm/', location.href).href });
    });
    return parseOutput(puzzle, lang, result.stdout, result.runMs ?? 0);
  } catch (error) {
    return { compileError: error instanceof Error ? error.message : String(error), executions: [], totalMs: 0 };
  } finally {
    window.clearTimeout(timer);
    worker?.terminate();
  }
}
