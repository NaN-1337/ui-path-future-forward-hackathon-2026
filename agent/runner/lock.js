import fs from 'node:fs';
import path from 'node:path';
import { writeJson } from '../../lib/contracts.js';

// Publish a complete lock atomically using an exclusive hard link, avoiding torn JSON.
export function acquireLock(runDir) {
  fs.mkdirSync(runDir, { recursive: true });
  const file = path.join(runDir, 'runner.lock');
  const token = { pid: process.pid, started_at: new Date().toISOString() };
  const source = `runner/lock-${process.pid}.json`;
  writeJson(runDir, source, token);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.linkSync(path.join(runDir, source), file);
        return () => {
          try { if (fs.readFileSync(file, 'utf8') === JSON.stringify(token, null, 2) + '\n') fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let owner;
        try { owner = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { if (err.code === 'ENOENT') continue; throw new Error('Runner lock is incomplete; inspect runner.lock before retrying'); }
        if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error('Invalid runner lock PID');
        try { process.kill(owner.pid, 0); } catch (err) {
          if (err.code === 'ESRCH') {
            // Move the stale inode aside; another contender may already have reclaimed it.
            const stale = `${file}.stale-${process.pid}`;
            try {
              fs.linkSync(file, stale);
              const inode = fs.statSync(stale).ino;
              if (fs.statSync(file).ino === inode) fs.unlinkSync(file);
            } catch (race) { if (race.code !== 'ENOENT') throw race; }
            finally { fs.rmSync(stale, { force: true }); }
            continue;
          }
          throw err;
        }
        throw new Error(`Runner already active (pid ${owner.pid})`);
      }
    }
    throw new Error('Could not acquire runner lock');
  } finally { fs.rmSync(path.join(runDir, source), { force: true }); }
}
