import fs from 'fs';
import path from 'path';
import Config from './config';
import logger from './logger';

class JsonFile<T> {
  constructor(private readonly name: string) { }

  private get file() { return path.join(Config.DATA_DIRECTORY, this.name); }

  public read(): T[] {
    try {
      if (!fs.existsSync(this.file)) return [];
      const items = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(items)) throw new Error('not a list');
      return items;
    } catch (err) {
      logger.error(`Could not read ${this.name}, starting empty: ${(err as Error).message}`);
      return [];
    }
  }

  public write(items: T[]) {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(items));
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      logger.error(`Could not save ${this.name}: ${(err as Error).message}`);
    }
  }
}

export default JsonFile;
