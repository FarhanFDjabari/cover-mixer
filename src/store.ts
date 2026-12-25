/** Keeps the current project in the browser, so a reload doesn't lose it. */
export interface StoredProject<Settings> {
  instrumental?: File
  voice?: { name: string; samples: Float32Array<ArrayBuffer> }
  settings?: Settings
}

const DATABASE = 'cover-mixer'
const STORE = 'project'

const finished = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

let database: Promise<IDBDatabase> | null = null

function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

/** Stores one part of the project, or removes it when there is no value. */
export async function store<Settings, Name extends keyof StoredProject<Settings>>(name: Name, value: StoredProject<Settings>[Name]): Promise<void> {
  const transaction = (await open()).transaction(STORE, 'readwrite')
  const saved = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
  if (value === undefined) transaction.objectStore(STORE).delete(name)
  else transaction.objectStore(STORE).put(value, name)
  return saved
}

export async function restore<Settings>(): Promise<StoredProject<Settings>> {
  const items = (await open()).transaction(STORE).objectStore(STORE)
  const [instrumental, voice, settings] = await Promise.all(['instrumental', 'voice', 'settings'].map((name) => finished(items.get(name))))
  return { instrumental, voice, settings }
}
