// Panel privado: marca un contacto como prueba (o lo devuelve a real). No borra nada:
// los contactos de prueba y sus visitas dejan de contar en las estadísticas del panel.
import { asegurarEsquema, json, claveCorrecta } from "../../../servidor/db.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.PANEL_CLAVE) return json({ ok: false, motivo: "panel_no_configurado" }, 503);
  if (!(await claveCorrecta(request.headers.get("x-clave"), env.PANEL_CLAVE))) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ ok: false, motivo: "clave" }, 401);
  }
  let c;
  try { c = JSON.parse(await request.text()); } catch (e) { return json({ ok: false }, 400); }
  const id = Number(c.id);
  if (!Number.isInteger(id) || id < 1 || (c.estado !== "prueba" && c.estado !== "nuevo")) return json({ ok: false }, 400);
  await asegurarEsquema(env.DB);
  const r = await env.DB.prepare("UPDATE leads SET estado = ? WHERE id = ?").bind(c.estado, id).run();
  return json({ ok: true, cambiados: (r.meta && r.meta.changes) || 0 });
}
