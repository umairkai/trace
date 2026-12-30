import type { TraceSnapshot } from '../../types/execution';

export function describeStep(snapshot: TraceSnapshot, sourceLine: string | undefined, isUncaughtError: boolean): string {
  const { event, error } = snapshot;
  if (error) {
    return isUncaughtError
      ? `Python stopped here. ${error.message}`
      : `Python raised ${error.type}. Step forward to see what happens next.`;
  }

  if (event === 'module_start') return 'Python starts here. Choose Next to walk through the code one step at a time.';
  if (event === 'complete') return 'Python reached the end of the program.';
  if (event === 'output') return 'Python sent a message to the console.';
  if (event === 'mutation') return 'Python changed the contents of an existing object. Open Memory to see what changed.';

  const frame = snapshot.callStack.at(-1);
  if (event === 'call' && frame) return `Python enters ${frame.signature}. This call has its own local variables.`;
  if (event === 'return' && frame) {
    return frame.returnValue !== undefined
      ? `${frame.functionName} hands back ${frame.returnValue} to the code that called it.`
      : `Python leaves ${frame.functionName} and returns to the code that called it.`;
  }

  const code = sourceLine ?? '';
  const definition = /^(?:async\s+)?def\s+(\w+)/.exec(code)?.[1];
  if (definition) return `Python defines ${definition} so it can be called later.`;
  if (/^(?:if|elif|while)\s/.test(code)) return 'Python checks the condition to decide which line to run next.';
  if (/^for\s/.test(code)) return 'Python checks for another item to run the loop with.';
  if (/^print\s*\(/.test(code)) return 'Python evaluates this print call. Its message will appear in the console.';
  if (/^return\b/.test(code)) return 'Python figures out the value to send back to the caller.';
  const assignment = /^(\w+)\s*(?:[+*%/-]?=)(?!=)/.exec(code)?.[1];
  if (assignment) return `Python evaluates the expression and stores the result in ${assignment}.`;
  return 'Python runs the highlighted line, then moves to the next step.';
}
