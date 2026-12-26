// Downloads the files of the engine and of the plugins, each once.
const modules = new Map<string, Promise<WebAssembly.Module>>();

/** A file by its path from the page, for this version of the engine. */
export function urlOf(path: string) {
  const url = new URL(path, document.baseURI);
  url.searchParams.set("v", __ENGINE_ID__);
  return url;
}

export async function fetchFile(path: string) {
  const url = urlOf(path), response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
  return response.blob();
}

export function fetchModule(path: string) {
  const { href } = urlOf(path);
  let loading = modules.get(href);
  if (!loading) {
    loading = fetchFile(path).then(async (body) => WebAssembly.compile(await body.arrayBuffer()));
    modules.set(href, loading);
    // A failed download may succeed the next time.
    loading.catch(() => modules.delete(href));
  }
  return loading;
}
