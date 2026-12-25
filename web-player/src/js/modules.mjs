// Downloads the files of the engine and of the plugins, each once.
const modules = new Map();

/** A file by its path from the page, for this version of the page. */
export function urlOf(path) {
  const url = new URL(path, document.baseURI);
  url.searchParams.set("v", window.SORAOTO_BUILD_ID);
  return url;
}

export function fetchModule(path) {
  const url = urlOf(path), { href } = url;
  if (!modules.has(href)) {
    const loading = (async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
      return WebAssembly.compile(await response.arrayBuffer());
    })();
    modules.set(href, loading);
    // A failed download may succeed the next time.
    loading.catch(() => modules.delete(href));
  }
  return modules.get(href);
}
