// Makes programs that stand in for konai-draw, and for what is not konai-draw: files that can be started by their path
// alone, on both platforms. For the tests and the smoke test.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const windows = process.platform === 'win32';

/**
 * Windows starts no script by its first line, so there a small .exe does it: it runs the .cjs beside it, whose name is
 * its own with .cjs added. The compiler is part of Windows.
 */
function compileLauncher(dir, node) {
  const [source, launcher] = [path.join(dir, 'launcher.cs'), path.join(dir, 'launcher.exe')];
  fs.writeFileSync(source, `
    using System.Diagnostics;
    class Launcher {
      static int Main(string[] args) {
        string all = "\\"" + Process.GetCurrentProcess().MainModule.FileName + ".cjs\\"";
        foreach (string arg in args) all += " \\"" + arg + "\\"";
        ProcessStartInfo start = new ProcessStartInfo(@"${node}", all);
        start.UseShellExecute = false;
        using (Process process = Process.Start(start)) { process.WaitForExit(); return process.ExitCode; }
      }
    }`);
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${launcher}`, source]);
  return launcher;
}

/** dir: a folder for what the programs need; they are put into it, or below it. node: the Node.js that runs them; the smoke test itself runs in Electron. */
exports.createPrograms = (dir, node) => {
  fs.mkdirSync(dir, { recursive: true });
  // A file without an ending is taken as the nearest package.json says, and that of konai-note says that it is a module.
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}');
  const launcher = windows ? compileLauncher(dir, node) : null;
  return {
    /** Makes file a program of this code, in place of the one before. On Windows its name has to end with .exe. */
    make: async (file, code, time = new Date()) => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      if (windows) {
        await fs.promises.writeFile(`${file}.cjs`, code);
        // The one before may be held for a moment after its end.
        await fs.promises.rm(file, { force: true, maxRetries: 20, retryDelay: 50 });
        await fs.promises.copyFile(launcher, file);
      } else await fs.promises.writeFile(file, `#!${node}\n${code}`.padEnd(4000), { mode: 0o755 });
      await fs.promises.utimes(file, time, time);
      return file;
    },
  };
};
