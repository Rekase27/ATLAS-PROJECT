import { strToU8, unzipSync, zipSync } from 'fflate';

/** Zips text files (UTF-8, DEFLATE level 6). Keys are vault paths. */
export function zipFiles(files: Record<string, string>): Uint8Array {
  const input: Record<string, Uint8Array> = {};
  for (const [path, text] of Object.entries(files)) input[path] = strToU8(text);
  return zipSync(input, { level: 6 });
}

export interface ZipLimits {
  zipBytes: number;
  totalBytes: number;
  fileBytes: number;
  /** Entries in the archive. Many tiny files would otherwise freeze the import preview. */
  files?: number;
}
export const LIMITS: Required<ZipLimits> = {
  zipBytes: 200 * 1024 * 1024,
  totalBytes: 500 * 1024 * 1024,
  fileBytes: 20 * 1024 * 1024,
  files: 20_000,
};

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

export class ImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportLimitError';
  }
}

/** Unpacks a zip, refusing oversized archives before inflating anything (zip-bomb guard). */
export function readZip(bytes: Uint8Array, limits: ZipLimits = LIMITS): { name: string; data: Uint8Array }[] {
  if (bytes.length > limits.zipBytes)
    throw new ImportLimitError(`This zip is larger than ${mb(limits.zipBytes)}, which is more than ATLAS can import at once.`);
  let total = 0;
  let count = 0;
  const maxFiles = limits.files ?? LIMITS.files;
  const tooBigFile = (name: string) =>
    new ImportLimitError(`“${name}” is larger than ${mb(limits.fileBytes)}, which is more than ATLAS can import.`);
  const tooBigTotal = () =>
    new ImportLimitError(`This zip unpacks to more than ${mb(limits.totalBytes)}, which is more than ATLAS can import at once.`);
  const entries = unzipSync(bytes, {
    filter(file) {
      if (file.name.endsWith('/')) return false;
      if (++count > maxFiles)
        throw new ImportLimitError(`This zip holds more than ${maxFiles.toLocaleString('en-US')} files, which is more than ATLAS can import at once.`);
      if (file.originalSize > limits.fileBytes) throw tooBigFile(file.name);
      total += file.originalSize;
      if (total > limits.totalBytes) throw tooBigTotal();
      return true;
    },
  });
  let actual = 0;
  const out: { name: string; data: Uint8Array }[] = [];
  for (const [name, data] of Object.entries(entries)) {
    if (data.length > limits.fileBytes) throw tooBigFile(name);
    actual += data.length;
    if (actual > limits.totalBytes) throw tooBigTotal();
    out.push({ name, data });
  }
  return out;
}
