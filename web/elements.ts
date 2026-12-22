export function get<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw Error("Missing " + id);
  return node as T;
}
export function text(id: string, value: string | number) {
  get(id).textContent = String(value);
}
