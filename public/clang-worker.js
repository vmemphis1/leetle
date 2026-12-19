importScripts('/compilers/clang/clang.js');

let compiler;
self.onmessage = async ({ data }) => {
  try {
    if (data.cmd === 'init') {
      compiler = await self.clangWasm.createCompiler(data.language, {
        compileArgs: ['-Werror=return-type'],
        baseUrl: new URL('/compilers/clang/', self.location.href),
      });
      self.postMessage({ type: 'initialized' });
    } else {
      const result = await compiler.run(data.source, '');
      self.postMessage({
        type: 'result',
        ok: result.exitCode === 0,
        stdout: result.stdout,
        error: result.errors.join('\n') || result.stderr,
        runMs: result.runMs,
      });
    }
  } catch (error) {
    self.postMessage({ type: 'result', ok: false, error: String(error) });
  }
};
