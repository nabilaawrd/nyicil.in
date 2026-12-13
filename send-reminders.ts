import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400000);

Deno.serve(async (req) => {
  const { data: cfgRows, error: ce } = await sb.from("push_config").select("k,v");
  if (ce) return new Response(JSON.stringify({ error: "config" }), { status: 500 });
  const cfg: Record<string, string> = {};
  (cfgRows || []).forEach((r: any) => (cfg[r.k] = r.v));
  if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return new Response("forbidden", { status: 403 });

  let opt: any = {};
  try { opt = await req.json(); } catch (_e) {}
  const today: string = opt.today || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  webpush.setVapidDetails("mailto:nabilawardatuadnin1324@gmail.com", cfg.vapid_public, cfg.vapid_private);

  const { data: subs } = await sb.from("push_subs").select("user_id,endpoint,p256dh,auth");
  const byUser = new Map<string, any[]>();
  (subs || []).forEach((s: any) => { if (!byUser.has(s.user_id)) byUser.set(s.user_id, []); byUser.get(s.user_id)!.push(s); });

  const report: any[] = [];
  for (const [uid, list] of byUser) {
    const { data: docs } = await sb.from("docs").select("id,data").eq("user_id", uid).or("id.eq.settings,id.like.bill-%,id.like.hist-%");
    const st = (docs || []).find((d: any) => d.id === "settings")?.data || {};
    const apps: any[] = st.apps || [];
    const people: any[] = st.people || [];
    const rem: number[] = (st.reminders || [{ days: 3 }, { days: 1 }]).map((r: any) => r.days);
    const days = new Set<number>([0, ...rem]);
    const lines: string[] = [];
    let soonest = 99;
    const items: { d: number; txt: string }[] = [];
    for (const row of docs || []) {
      const b: any = row.data;
      if (!b || b.kind !== "bill") continue;
      const left = (b.amount || 0) - (b.paid || 0);
      if (left <= 0 || !b.due) continue;
      const d = dayDiff(b.due, today);
      const late = d < 0 && d >= -3;
      if (!days.has(d) && !late) continue;
      const app = apps.find((a) => a.id === b.appId)?.name || b.appId;
      const p = people.find((x) => x.id === b.personId);
      const who = p && !p.me ? " (" + p.name + ")" : "";
      items.push({ d, txt: app + who + " " + rp(left) });
    }
    const nf = Object.assign({ weekly: true, tagih: true, telat: true }, st.notif || {});
    const pname = (id: string) => people.find((x) => x.id === id)?.name || id;
    const aname = (id: string) => apps.find((a) => a.id === id)?.name || id;
    const isMe = (id: string) => !!people.find((x) => x.id === id && x.me) || id === "me";
    const bills = (docs || []).map((r: any) => r.data).filter((b: any) => b && b.kind === "bill");
    const hists = (docs || []).map((r: any) => r.data).filter((h: any) => h && h.kind === "hist");
    const sDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return d + " " + ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Agu","Sep","Okt","Nov","Des"][m - 1]; };
    const extra: { title: string; body: string; tag: string }[] = [];
    const dow = new Date(today + "T12:00:00Z").getUTCDay();
    if (nf.weekly && (dow === 1 || opt.forceWeekly)) {
      const wk = bills.filter((b: any) => isMe(b.personId) && b.due && (b.amount - (b.paid || 0)) > 0 && dayDiff(b.due, today) >= 0 && dayDiff(b.due, today) <= 6).sort((a: any, b: any) => a.due < b.due ? -1 : 1);
      const tot = wk.reduce((s: number, b: any) => s + b.amount - (b.paid || 0), 0);
      extra.push({ tag: "nyicil-minggu", title: "Minggu ini", body: wk.length ? "Bayar " + rp(tot) + " sampai Minggu. Paling dekat: " + aname(wk[0].appId) + " " + sDate(wk[0].due) + " " + rp(wk[0].amount - (wk[0].paid || 0)) + "." : "Tidak ada tagihanmu yang jatuh tempo minggu ini." });
    }
    if (nf.tagih) {
      const tg = bills.filter((b: any) => !isMe(b.personId) && !b.reimbursed && b.due && dayDiff(b.due, today) === 2 && (b.amount - (b.paidOther || 0)) > 0);
      if (tg.length) extra.push({ tag: "nyicil-tagih", title: "Jangan lupa tagih", body: tg.map((b: any) => pname(b.personId) + " belum ganti " + aname(b.appId) + " " + rp(b.amount - (b.paidOther || 0)) + " (" + sDate(b.due) + ")").join("\n") + "\nKetuk untuk kirim pesan tagih." });
    }
    if (nf.telat && (dow === 1 || dow === 4 || opt.forceTelat)) {
      const per: Record<string, number> = {};
      hists.forEach((h: any) => { if (!isMe(h.personId) && !h.reimbursed && h.date && dayDiff(today, h.date) >= 7) per[h.personId] = (per[h.personId] || 0) + (h.claim != null ? h.claim : h.amount); });
      bills.forEach((b: any) => { if (!isMe(b.personId) && !b.reimbursed && b.due && dayDiff(today, b.due) >= 1) per[b.personId] = (per[b.personId] || 0) + (b.amount - (b.paidOther || 0)); });
      const ks = Object.keys(per).filter((k) => per[k] > 0);
      if (ks.length) extra.push({ tag: "nyicil-telat", title: "Talangan belum diganti", body: ks.map((k) => pname(k) + " " + rp(per[k])).join(", ") + ". Mungkin waktunya ditagih." });
    }
    const msgs: { title: string; body: string; tag: string; url?: string }[] = [];
    if (items.length) {
    items.sort((a, b) => a.d - b.d);
    const label = (d: number) => (d < 0 ? "Terlewat" : d === 0 ? "Hari ini" : d === 1 ? "Besok" : d + " hari lagi");
    const groups = new Map<number, string[]>();
    items.forEach((i) => { if (!groups.has(i.d)) groups.set(i.d, []); groups.get(i.d)!.push(i.txt); });
    groups.forEach((v, d) => lines.push(label(d) + ": " + v.join(", ")));
    soonest = items[0].d;
    const title = soonest < 0 ? "Ada tagihan terlewat" : soonest === 0 ? "Tagihan jatuh tempo hari ini" : "Tagihan segera jatuh tempo";
    msgs.push({ title, body: lines.join("\n"), tag: "nyicil-tagihan" });
    }
    extra.forEach((m) => msgs.push(Object.assign({ url: m.tag === "nyicil-minggu" ? "./" : "./#piutang" }, m)));
    if (!msgs.length) { report.push({ uid, sent: 0, note: "tidak ada" }); continue; }
    if (opt.dry) { report.push({ uid, dry: true, msgs }); continue; }
    let sent = 0, gone = 0, fail = 0;
    for (const m of msgs) {
      const payload = JSON.stringify({ title: m.title, body: m.body, url: m.url || "./", tag: m.tag });
      for (const s of list) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 43200, urgency: "high" });
          sent++;
        } catch (e: any) {
          if (e && (e.statusCode === 404 || e.statusCode === 410)) { gone++; await sb.from("push_subs").delete().eq("user_id", uid).eq("endpoint", s.endpoint); }
          else { fail++; console.log("push gagal", e?.statusCode, String(e?.body || e?.message || e).slice(0, 200)); }
        }
      }
    }
    report.push({ uid, sent, gone, fail });
  }
  return new Response(JSON.stringify({ today, report }), { headers: { "Content-Type": "application/json" } });
});
