"use client";
import { readGrupSes, writeGrupSes, grupSaniye } from "@/lib/grupSes";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { LngLat } from "./geo";
import {useTranslations} from "next-intl";

export type Member = { id: string; name: string; color: string; pos: LngLat | null; cur: number; leader: boolean; /** G-025: bağlantısı kopan üye son konumuyla kalır */ online: boolean; seen: number };
const COLORS = ["#2F7BF6", "#1F9D6B", "#C2410C", "#7C3AED", "#DB2777", "#0891B2", "#CA8A04", "#475569"];
const colorFor = (id: string) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

/** Grup turu: Supabase Realtime (broadcast + presence). Veritabanı tablosu gerekmez; kod, kanal adıdır. */
export function useGroup(opts: { code?: string; leader: boolean; name: string; pos: LngLat | null; cur: number; onStop: (cur: number) => void }) {
  const t = useTranslations("ui");
  const { code, leader, name, pos, cur, onStop } = opts;
  const [members, setMembers] = useState<Member[]>([]);
  const [status, setStatus] = useState<"off" | "connecting" | "ok" | "error">("off");
  const ch = useRef<RealtimeChannel | null>(null);
  const myId = useRef("");
  const latest = useRef({ pos, cur, name, leader });
  const onStopRef = useRef(onStop);
  // G-031: turist rehberinin bilinen son durağı. Değişince üye de o durağa geçer.
  const leaderCur = useRef<number | null>(null);
  const beatCur = useRef<number | null>(null);
  const known = useRef(new Map<string, Member>());
  latest.current = { pos, cur, name, leader }; onStopRef.current = onStop;

  // G-031: Supabase sık konum paylaşımını sınırlıyor ve aşılınca kanalı kapatıyor.
  // Konum yalnızca durak değişince ya da 15 metreden fazla yer değişince, en fazla 12 saniyede bir paylaşılır.
  const sent = useRef<{ pos: LngLat | null; cur: number; at: number } | null>(null);
  const track = useCallback(() => {
    const c = ch.current; if (!c) return;
    const l = latest.current; const s = sent.current;
    if (s && s.cur === l.cur && Date.now() - s.at < 60000) {
      const moved = !s.pos || !l.pos ? s.pos !== l.pos : Math.hypot((l.pos[0] - s.pos[0]) * 87000, (l.pos[1] - s.pos[1]) * 111000) > (l.leader ? 15 : 30);
      if (!moved) return;
    }
    sent.current = { pos: l.pos, cur: l.cur, at: Date.now() };
    void c.track({ name: l.name, pos: l.pos, cur: l.cur, leader: l.leader }).catch(() => {});
  }, []);
  // G-031: kanal kapanırsa ya da hata verirse birkaç saniye sonra yeniden bağlanılır
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!code || !name) return;
    // G-025: kimlik kalıcı, siteyi kapatıp açan üye aynı kişi olarak döner
    let id: string | null = null;
    try { id = localStorage.getItem("afyon-gid"); } catch { /* yok say */ }
    if (!id) { id = Math.random().toString(36).slice(2, 10); try { localStorage.setItem("afyon-gid", id); } catch { /* yok say */ } }
    myId.current = id;
    let done = false; let again: ReturnType<typeof setTimeout> | null = null;
    const sb = createClient();
    const c = sb.channel(`grup:${code}`, { config: { presence: { key: id }, broadcast: { self: false } } });
    ch.current = c; setStatus("connecting");
    try { for (const m of JSON.parse(localStorage.getItem(`afyon-grup-uyeler-${code}`) ?? "[]") as Member[]) known.current.set(m.id, { ...m, online: false }); } catch { /* yok say */ }
    c.on("presence", { event: "sync" }, () => {
      const st = c.presenceState() as Record<string, { name: string; pos: LngLat | null; cur: number; leader: boolean }[]>;
      const live = Object.entries(st).map(([key, v]) => ({ id: key, name: v[0]?.name ?? t("traveler_c4a46"), color: colorFor(key), pos: v[0]?.pos ?? null, cur: v[0]?.cur ?? 0, online: true, seen: Date.now(), leader: Boolean(v[0]?.leader) }));
      // G-025: daha önce görülen ama şu an bağlı olmayan üyeler son konum ve zamanla listede kalır
      const now = Date.now();
      for (const m of live) { const prev = known.current.get(m.id); known.current.set(m.id, { ...m, pos: m.pos ?? prev?.pos ?? null, online: true, seen: m.pos ? now : prev?.seen ?? now }); }
      known.current.forEach((m, k) => {
        if (live.some((x) => x.id === k)) return;
        // Aynı adla yeniden bağlanan üyenin eski kaydı silinir, listede iki kez görünmez
        if (live.some((x) => x.name === m.name)) known.current.delete(k); else known.current.set(k, { ...m, online: false });
      });
      try { localStorage.setItem(`afyon-grup-uyeler-${code}`, JSON.stringify([...known.current.values()])); } catch { /* yok say */ }
      const list = [...known.current.values()];
      setMembers(list);
      // G-026: sonradan katılan üye, turist rehberinin o anki anlatımını yakalasın
      if (latest.current.leader) {
        // G-028/G-030: sonradan katılana ya da geri dönene anlatımın o anki saniyesi gönderilir
        const la = readGrupSes(code);
        if (la) void c.send({ type: "broadcast", event: "ses", payload: { src: la.src, action: la.action, t: grupSaniye(la) } });
      }
      // Sonradan katılan üye, rehberin bulunduğu durağa geçer
      if (!latest.current.leader) {
        const l = list.find((m) => m.leader && m.online);
        if (l && l.cur !== leaderCur.current) { leaderCur.current = l.cur; onStopRef.current(l.cur); }
      }
    })
      .on("broadcast", { event: "leave" }, ({ payload }) => {
        known.current.delete(String(payload?.id)); setMembers([...known.current.values()]);
        try { localStorage.setItem(`afyon-grup-uyeler-${code}`, JSON.stringify([...known.current.values()])); } catch { /* yok say */ }
      })
      .on("broadcast", { event: "ses" }, ({ payload }) => {
        if (latest.current.leader || !payload?.src) return;
        writeGrupSes({ src: String(payload.src), action: payload.action === "play" ? "play" : "pause", t: Number(payload.t) || 0, at: Date.now() }, code);
        dispatchEvent(new CustomEvent("grup-ses-al", { detail: payload }));
      })
      .on("broadcast", { event: "stop" }, ({ payload }) => {
        if (latest.current.leader) return;
        const n = Number(payload?.cur) || 0;
        // Nabız yalnızca turist rehberinin durağı değiştiyse üyeyi taşır, üye arada başka durağa bakabilir
        if (payload?.beat && n === beatCur.current) return;
        beatCur.current = n; onStopRef.current(n);
      })
      .subscribe((s) => {
        if (s === "SUBSCRIBED") { setStatus("ok"); sent.current = null; track(); }
        else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          if (done) return;
          setStatus("error");
          if (!again) again = setTimeout(() => setRetry((n) => n + 1), 3000);
        }
      });
    return () => { done = true; if (again) clearTimeout(again); ch.current = null; leaderCur.current = null; void sb.removeChannel(c); setStatus("off"); };
  }, [code, name, track, t, retry]);

  // Konum/durak değişince, en fazla 12 sn'de bir paylaş (G-031)
  const last = useRef(0);
  useEffect(() => {
    if (status !== "ok") return;
    // G-032: kalabalık grupta (40 kişi) Supabase mesaj sınırına takılmamak için üyeler konumunu en fazla 45 saniyede bir paylaşır
    const wait = Math.max(0, (leader ? 12000 : 45000) - (Date.now() - last.current));
    const t = setTimeout(() => { last.current = Date.now(); track(); }, wait);
    return () => clearTimeout(t);
  }, [pos, cur, status, track]);

  // G-026: turist rehberinin anlatım komutlarını gruba ilet
  useEffect(() => {
    if (!leader || !code) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ src: string; action: string; t: number }>).detail;
      void ch.current?.send({ type: "broadcast", event: "ses", payload: d });
    };
    addEventListener("grup-ses-gonder", on);
    // G-030: her 5 saniyede bir anlatımın grupta nerede olduğu yeniden gönderilir.
    // Bağlantısı kopup gelen, sayfayı yenileyen ya da sesi duran üye kendiliğinden yakalar.
    // G-031: nabızda turist rehberinin durağı da gider, kaçırılan bir durak geçişi en geç 5 saniyede telafi edilir
    const beat = setInterval(() => {
      void ch.current?.send({ type: "broadcast", event: "stop", payload: { cur: latest.current.cur, beat: true } });
      const la = readGrupSes(code);
      if (la) void ch.current?.send({ type: "broadcast", event: "ses", payload: { src: la.src, action: la.action, t: grupSaniye(la), beat: true } });
    }, 5000);
    return () => { removeEventListener("grup-ses-gonder", on); clearInterval(beat); };
  }, [leader, code]);

  // G-030: bağlantı durumu oynatıcılara bildirilir. Bağlantı yoksa üye anlatımı kendisi oynatabilir.
  useEffect(() => {
    if (!code) return;
    const send = () => dispatchEvent(new CustomEvent("grup-baglanti", { detail: { ok: status === "ok" && navigator.onLine } }));
    send();
    addEventListener("online", send); addEventListener("offline", send);
    return () => { removeEventListener("online", send); removeEventListener("offline", send); };
  }, [status, code]);

  const broadcastStop = useCallback((n: number) => { void ch.current?.send({ type: "broadcast", event: "stop", payload: { cur: n } }); }, []);
  /** G-025: üye turdan bilerek ayrılınca diğerlerinin listesinden de çıkar */
  const leave = useCallback(async () => { await ch.current?.send({ type: "broadcast", event: "leave", payload: { id: myId.current } }).catch(() => {}); }, []);
  return { members, status, myId: myId.current, broadcastStop, leave };
}
