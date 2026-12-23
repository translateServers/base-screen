/**
 * 把 public/ 下的根相对资源转成当前部署基路径下的地址。
 *
 * Vite dev server 的 `BASE_URL` 是 `/`，返回原样的 `/cover.svg`；
 * 静态站点（例如 GitHub Pages 的 `/base-screen/`）构建时返回带基路径的地址。
 */
export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL;
  const prefix = base.endsWith('/') ? base : `${base}/`;
  const relativePath = path.startsWith('/') ? path.slice(1) : path;
  return `${prefix}${relativePath}`;
}
