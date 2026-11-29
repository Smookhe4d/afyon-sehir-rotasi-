/** G-030: Grup turunda anlatımın ortak durumu. Turist rehberi yazar, üyeler okur.
 *  Telefonda saklanır, böylece sayfadan çıkıp dönen turist rehberi ya da üye anlatımın grupta nerede olduğunu bilir. */
export type GrupSes = { src: string; action: "play" | "pause"; t: number; at: number };

function key(code?: string | null) {
  const c = code ?? (typeof location !== "undefined" ? new URLSearchParams(location.search).get("grup") : null);
  return c ? `afyon-grup-ses-${c}` : null;
}
export function readGrupSes(code?: string | null): GrupSes | null {
  const k = key(code); if (!k) return null;
  try {
    const s = JSON.parse(localStorage.getItem(k) ?? "null") as GrupSes | null;
    // Üç saatten eski durum geçersiz sayılır
    return s && Date.now() - s.at < 3 * 3600e3 ? s : null;
  } catch { return null; }
}
export function writeGrupSes(s: GrupSes, code?: string | null) {
  const k = key(code); if (!k) return;
  try { localStorage.setItem(k, JSON.stringify(s)); } catch { /* yok say */ }
}
/** Anlatım çalıyorsa şu an grubun hangi saniyede olduğu */
export const grupSaniye = (s: GrupSes) => (s.action === "play" ? s.t + (Date.now() - s.at) / 1000 : s.t);
