import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';

// BuildKit can skip sending an extracted file if its name, size and mtime
// match the previous build. Asset hashes change without changing the size of
// index.html, sw.js or files.json. Keep archives reproducible, but give each
// version of a file its own ZIP timestamp. ZIP stores local calendar fields
// at two-second precision. Use daytime hours to avoid DST transitions.
function contentTime(bytes) {
  const [year, month, day, hour, minute, second] = createHash('sha256').update(bytes).digest();
  return new Date(
    2001 + (year % 24),
    month % 12,
    1 + (day % 28),
    8 + (hour % 12),
    minute % 60,
    2 * (second % 30),
  );
}

export function releaseZip(entries) {
  const files = {};
  for (const name of Object.keys(entries).sort()) {
    const bytes = entries[name];
    files[name] = [bytes, { mtime: contentTime(bytes) }];
  }
  return zipSync(files, { level: 9 });
}
