// The tracker: one JSON file in the app's root that remembers every thread ever pulled, so a
// pull never brings back one you've already seen, ignored or answered.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EMPTY = () => ({ version: 1, threads: {}, subreddits: {}, pulls: [] });

export function createStore(file) {
  let data = null;
  let writing = Promise.resolve();

  async function load() {
    if (!data) data = existsSync(file) ? { ...EMPTY(), ...JSON.parse(await readFile(file, 'utf8')) } : EMPTY();
    return data;
  }

  // Writes go one after another, each to a temp file renamed over the tracker, so a crash
  // mid-write never leaves half a file.
  function save() {
    const snapshot = JSON.stringify(data, null, 2);
    writing = writing.then(async () => {
      await writeFile(`${file}.tmp`, snapshot);
      await rename(`${file}.tmp`, file);
    });
    return writing;
  }

  return { load, save };
}

// The app's one tracker, tracker.json in the app's root.
export const store = createStore(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tracker.json'));
