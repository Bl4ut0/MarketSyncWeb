import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from 'quickjs-emscripten-core';
import { parseOutput } from './moduleV1.js';

export async function runModule(framework: number, source: string, input: unknown) {
  if (framework !== 1 || typeof source !== 'string' || source.length > 16384) throw Error('Unsupported framework or source length.');
  const vm = await newQuickJSWASMModuleFromVariant(variant);
  const raw = vm.evalCode(
    // Compile a function body inside the guest only. No authored text is part of the wrapper syntax.
    `"use strict";
    const execute = new Function("market", "quotes", "total", "version", ${JSON.stringify('"use strict";\n' + source)});
    const input = ${JSON.stringify(input)};
    JSON.stringify(execute(input.market, input.quotes, input.total, input.version));`,
    { memoryLimitBytes: 8 * 1024 * 1024, maxStackSizeBytes: 256 * 1024,
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 150) });
  return parseOutput(raw);
}
