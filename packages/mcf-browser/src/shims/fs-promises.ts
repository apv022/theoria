import {
  readVirtualFile,
  readVirtualText,
  readVirtualFolder,
  realVirtualPath,
  virtualStat,
} from "../vfs";

const readFile = (
  path: string,
  encoding?: string,
): Promise<Uint8Array | string> =>
  Promise.resolve(encoding ? readVirtualText(path) : readVirtualFile(path));

const readdir = (path: string) => Promise.resolve(readVirtualFolder(path));
const stat = (path: string) => Promise.resolve(virtualStat(path));
const realpath = (path: string) => Promise.resolve(realVirtualPath(path));

export { readFile, readdir, realpath, stat };
export default { readFile, readdir, realpath, stat };
