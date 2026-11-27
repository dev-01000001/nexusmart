// Pure pagination URL builders for the root-host site directory (`/` and `/shops`).
// Kept dependency-free so Server Components and `node --test` can both import it directly.

export function homeDirectoryPageHref(page: number): string {
  return page <= 1 ? "/#shop-directory" : `/?page=${page}#shop-directory`;
}

export function storesDirectoryPageHref(page: number): string {
  return page <= 1 ? "/shops" : `/shops?page=${page}`;
}
