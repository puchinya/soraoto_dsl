// The tables of the browser that keep songs. The same interface over the memory serves tests and browsers without a database.
export const TABLES = ["songs", "modules", "settings", "versions", "synced", "bodies", "resources", "plugins", "users", "assets"] as const;
export type Table = (typeof TABLES)[number];
export interface Row { id: string }
export interface Database {
  all<T extends Row>(table: Table): Promise<T[]>;
  get<T extends Row>(table: Table, id: string): Promise<T | undefined>;
  put(table: Table, row: Row): Promise<void>;
  /** Writes only when the row still has this `rev`, or is not there when `rev` is undefined. */
  swap(table: Table, row: Row & { rev: number }, rev: number | undefined): Promise<boolean>;
  delete(table: Table, id: string): Promise<void>;
}

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** `made` is called when the browser had no database, and has an empty one now. */
export async function openDatabase(factory: IDBFactory, made: () => void = () => {}): Promise<Database> {
  const request = factory.open("soraoto", 4);
  request.onupgradeneeded = ({ oldVersion }) => { if (!oldVersion) made(); for (const t of TABLES) if (!request.result.objectStoreNames.contains(t)) request.result.createObjectStore(t, { keyPath: "id" }); };
  const db = await done(request);
  // A tab with the next version of the page waits for this.
  db.onversionchange = () => db.close();
  /** Resolves when the browser has written, and not before. */
  const write = <T>(table: Table, f: (store: IDBObjectStore) => Promise<T>) => new Promise<T>((resolve, reject) => {
    const tr = db.transaction(table, "readwrite", { durability: "strict" });
    let result: T;
    tr.oncomplete = () => resolve(result);
    tr.onerror = tr.onabort = () => reject(tr.error ?? new Error("the browser did not write"));
    f(tr.objectStore(table)).then((r) => { result = r; }, (e) => { reject(e); });
  });
  return {
    all: (table) => done(db.transaction(table).objectStore(table).getAll()),
    get: (table, id) => done(db.transaction(table).objectStore(table).get(id)),
    put: (table, row) => write(table, async (s) => { await done(s.put(row)); }),
    swap: (table, row, rev) => write(table, async (s) => { const old = await done(s.get(row.id)) as { rev: number } | undefined; if (old?.rev !== rev) return false; await done(s.put(row)); return true; }),
    delete: (table, id) => write(table, async (s) => { await done(s.delete(id)); }),
  };
}

export function memoryDatabase(): Database {
  const tables = Object.fromEntries(TABLES.map((t) => [t, new Map<string, Row>()])) as Record<Table, Map<string, Row>>;
  const read = (row: Row | undefined): any => row && structuredClone(row);
  return {
    all: async (table) => [...tables[table].values()].map(read),
    get: async (table, id) => read(tables[table].get(id)),
    put: async (table, row) => { tables[table].set(row.id, structuredClone(row)); },
    async swap(table, row, rev) { if (read(tables[table].get(row.id))?.rev !== rev) return false; tables[table].set(row.id, structuredClone(row)); return true; },
    delete: async (table, id) => { tables[table].delete(id); },
  };
}
