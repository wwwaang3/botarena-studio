// BotArena program entrypoint (Node 22, standard library only).
// Copies game/ and screenshots/ to /output (or $MAKEFUN_OUTPUT_DIR) and writes
// deterministic /output/dossier.json via the vendored makefun-game.ts library.
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const GATE_CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function diagnoseRefusal(dir: string, err: Error): string {
  const issues: string[] = [];
  const gameDir = join(dir, 'game');
  if (!existsSync(gameDir) || !lstatSync(gameDir).isDirectory()) {
    issues.push('dossier: game/ directory is missing');
  } else {
    let entries = 0;
    let totalBytes = 0;
    let hasIndex = false;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      const abs = rel ? join(gameDir, rel) : gameDir;
      for (const item of readdirSync(abs, { withFileTypes: true })) {
        const sub = rel ? `${rel}/${item.name}` : item.name;
        const full = join(gameDir, sub);
        const st = lstatSync(full);
        entries++;
        if (Buffer.byteLength(sub) > (GATE_CAPS.game_path_max_bytes ?? GAME_PATH_MAX_BYTES)) {
          issues.push(`dossier cap: game/${sub} exceeds path length limit`);
        }
        if (st.isDirectory()) stack.push(sub);
        else if (st.isFile()) {
          totalBytes += st.size;
          if (sub === 'index.html') {
            hasIndex = true;
            if (st.size > INDEX_HTML_MAX_BYTES) issues.push(`dossier cap: game/index.html is ${st.size} bytes`);
          }
        } else {
          issues.push(`dossier: game/${sub} must be a plain file or directory`);
        }
      }
    }
    if (!hasIndex) issues.push('dossier: game/index.html is missing');
    if (entries > (GATE_CAPS.game_max_files ?? Infinity)) issues.push(`dossier cap: game/ has ${entries} entries`);
    if (totalBytes > (GATE_CAPS.game_max_bytes ?? Infinity)) issues.push(`dossier cap: game/ is ${totalBytes} bytes`);
  }

  const shotsDir = join(dir, 'screenshots');
  if (!existsSync(shotsDir) || !lstatSync(shotsDir).isDirectory()) {
    issues.push('dossier: screenshots/ directory is missing');
  } else {
    const names = readdirSync(shotsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    const maxCount = Math.min(GATE_CAPS.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
    const maxSize = Math.min(GATE_CAPS.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
    if (names.length === 0) issues.push('dossier: screenshots/ contains no images');
    if (names.length > maxCount) issues.push(`dossier cap: screenshots/ has ${names.length} files (max ${maxCount})`);
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of names) {
      const p = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        issues.push(`dossier: invalid screenshot filename screenshots/${name}`);
      }
      const size = lstatSync(p).size;
      if (size > maxSize) issues.push(`dossier cap: screenshots/${name} is ${size} bytes (max ${maxSize})`);
      const head = Buffer.alloc(8);
      const fd = openSync(p, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      if (!head.equals(pngSig) && !isJpeg) {
        issues.push(`dossier: screenshots/${name} is neither PNG nor JPEG`);
      }
    }
  }

  if (issues.length === 0) return `main.ts: failed to write dossier.json: ${err.message}`;
  return [`main.ts: dossier refused (${issues.length}):`, ...issues.map((i) => `  - ${i}`), `(${err.message})`].join('\n');
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  cpSync(join(ROOT_DIR, 'game'), join(OUTPUT_DIR, 'game'), { recursive: true });
  mkdirSync(join(OUTPUT_DIR, 'screenshots'), { recursive: true });
  const srcShots = join(ROOT_DIR, 'screenshots');
  if (existsSync(srcShots)) {
    cpSync(srcShots, join(OUTPUT_DIR, 'screenshots'), { recursive: true });
  }

  try {
    const dossierBytes = buildDossier(OUTPUT_DIR, GATE_CAPS);
    writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossierBytes);
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    console.error(diagnoseRefusal(OUTPUT_DIR, err));
    process.exitCode = 1;
  }
}

main();
