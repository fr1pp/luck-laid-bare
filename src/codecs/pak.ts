import { join } from "node:path";
import { ZipReader } from "./zip.ts";

/** The files under a folder of the game's paks matching a pattern, by path whatever its case. */
export class Paks {
  private readonly files = new Map<string, [ZipReader, string]>();

  static async open(game: string, pattern: string, folder: string): Promise<Paks> {
    const paks = new Paks();
    const paths = [...new Bun.Glob(pattern).scanSync({ cwd: join(game, "Data") })].sort();
    for (const path of paths) {
      const pak = await ZipReader.open(join(game, "Data", path));
      for (const name of pak.names()) {
        const key = name.toLowerCase();
        if (!key.startsWith(folder.toLowerCase())) continue;
        const other = paks.files.get(key);
        if (other) throw new Error(`${name} is in both ${other[0].path} and ${pak.path}`);
        paks.files.set(key, [pak, name]);
      }
    }
    return paks;
  }

  has(name: string): boolean {
    return this.files.has(name.toLowerCase());
  }

  read(name: string): Promise<Uint8Array> {
    const found = this.files.get(name.toLowerCase());
    if (!found) throw new Error(`${name} isn't in the game's paks`);
    return found[0].read(found[1]);
  }
}
