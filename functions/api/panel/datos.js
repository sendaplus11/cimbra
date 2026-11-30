// Panel privado de Carlos: contactos y embudo de uso. Protegido con la clave PANEL_CLAVE,
// que se define como secreto en Cloudflare Pages (Configuración → Variables y secretos).
import { asegurarEsquema, json, claveCorrecta } from "../../../servidor/db.js";

// Contactos de prueba: los marcados como "prueba" en el panel y los de correos del propio dominio.
export const ES_PRUEBA = "(estado = 'prueba' OR correo LIKE '%@obralyt.com' OR correo LIKE '%.obralyt.com')";
// Las visitas de las sesiones de esos contactos de prueba tampoco cuentan en las estadísticas.
const SIN_PRUEBAS = " AND sesion NOT IN (SELECT sesion FROM leads WHERE sesion IS NOT NULL AND " + ES_PRUEBA + ")";

export async function onRequestGet({ request, env }) {
  if (!env.DB || !env.PANEL_CLAVE) return json({ ok: false, motivo: "panel_no_configurado" }, 503);
  if (!(await claveCorrecta(request.headers.get("x-clave"), env.PANEL_CLAVE))) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ ok: false, motivo: "clave" }, 401);
  }
  await asegurarEsquema(env.DB);
  const url = new URL(request.url);
  const dias = Math.min(365, Math.max(1, Number(url.searchParams.get("dias")) || 30));
  const desde = new Date(Date.now() - dias * 864e5).toISOString();
  const db = env.DB;
  const q = (sql, ...args) => db.prepare(sql).bind(...args).all().then((r) => r.results || []);

  const [leads, embudo, porDia, fuentes, paises, dispositivos, secciones, preguntas, botones, activaciones, porContenido, activacionesPorContenido, prospeccion, leadsProspeccion] = await Promise.all([
    q("SELECT *, CASE WHEN " + ES_PRUEBA + " THEN 1 ELSE 0 END AS es_prueba FROM leads ORDER BY creado DESC LIMIT 1000"),
    q("SELECT nombre, COUNT(DISTINCT sesion) AS sesiones, COUNT(*) AS veces FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " GROUP BY nombre ORDER BY sesiones DESC", desde),
    q("SELECT substr(creado,1,10) AS dia, COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " GROUP BY dia ORDER BY dia", desde),
    q(`SELECT COALESCE(NULLIF(utm_source,''), CASE WHEN referencia IS NULL OR referencia = '' THEN 'directo' ELSE referencia END) AS fuente,
       COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?${SIN_PRUEBAS} AND nombre = 'visita' GROUP BY fuente ORDER BY sesiones DESC LIMIT 25`, desde),
    q("SELECT COALESCE(pais,'?') AS pais, COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " GROUP BY pais ORDER BY sesiones DESC LIMIT 25", desde),
    q("SELECT dispositivo, COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " GROUP BY dispositivo ORDER BY sesiones DESC", desde),
    q("SELECT json_extract(datos,'$.seccion') AS seccion, COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " AND nombre = 'seccion_vista' GROUP BY seccion ORDER BY sesiones DESC", desde),
    q("SELECT json_extract(datos,'$.pregunta') AS pregunta, COUNT(*) AS veces FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " AND nombre = 'pregunta_abierta' GROUP BY pregunta ORDER BY veces DESC", desde),
    q("SELECT nombre || COALESCE(' · ' || json_extract(datos,'$.ubicacion'), '') AS boton, COUNT(*) AS veces FROM eventos WHERE creado >= ?" + SIN_PRUEBAS + " AND nombre LIKE 'clic_%' GROUP BY boton ORDER BY veces DESC LIMIT 30", desde),
    // Activación calificada: completó el análisis de SU PROPIO archivo (no el ejemplo), por canal de origen.
    q(`SELECT COALESCE(NULLIF(utm_source,''), CASE WHEN referencia IS NULL OR referencia = '' THEN 'directo' ELSE referencia END) AS fuente,
       COUNT(DISTINCT sesion) AS sesiones FROM eventos WHERE creado >= ?${SIN_PRUEBAS} AND nombre = 'analisis_completado' AND json_extract(datos,'$.origen') = 'archivo'
       GROUP BY fuente ORDER BY sesiones DESC LIMIT 25`, desde),
    // Por pieza de contenido (utm_content): qué video o post concreto trae visitas y activaciones.
    q(`SELECT COALESCE(NULLIF(utm_source,''),'?') || ' · ' || utm_content AS pieza, COUNT(DISTINCT sesion) AS sesiones
       FROM eventos WHERE creado >= ?${SIN_PRUEBAS} AND nombre = 'visita' AND COALESCE(utm_content,'') <> '' GROUP BY pieza ORDER BY sesiones DESC LIMIT 25`, desde),
    q(`SELECT COALESCE(NULLIF(utm_source,''),'?') || ' · ' || utm_content AS pieza, COUNT(DISTINCT sesion) AS sesiones
       FROM eventos WHERE creado >= ?${SIN_PRUEBAS} AND nombre = 'analisis_completado' AND json_extract(datos,'$.origen') = 'archivo' AND COALESCE(utm_content,'') <> ''
       GROUP BY pieza ORDER BY sesiones DESC LIMIT 25`, desde),
    // Prospección por empresa (enlaces obralyt.com/c/<código>): embudo de cada constructora contactada.
    q(`SELECT utm_content AS empresa,
       COUNT(DISTINCT CASE WHEN nombre = 'visita' THEN sesion END) AS visitas,
       COUNT(DISTINCT CASE WHEN nombre = 'presupuesto_cargado' THEN sesion END) AS cargas,
       COUNT(DISTINCT CASE WHEN nombre = 'analisis_completado' AND json_extract(datos,'$.origen') = 'archivo' THEN sesion END) AS completados,
       MIN(creado) AS primera, MAX(creado) AS ultima
       FROM eventos WHERE creado >= ?${SIN_PRUEBAS} AND utm_medium = 'prospeccion' AND COALESCE(utm_content,'') <> ''
       GROUP BY utm_content ORDER BY completados DESC, cargas DESC, visitas DESC LIMIT 500`, desde),
    q(`SELECT utm_content AS empresa, COUNT(*) AS leads FROM leads
       WHERE creado >= ? AND utm_medium = 'prospeccion' AND COALESCE(utm_content,'') <> '' AND NOT ${ES_PRUEBA}
       GROUP BY utm_content`, desde),
  ]);
  const leadsPorEmpresa = Object.fromEntries(leadsProspeccion.map((l) => [l.empresa, l.leads]));
  for (const p of prospeccion) p.leads = leadsPorEmpresa[p.empresa] || 0;
  return json({ ok: true, dias, leads, embudo, porDia, fuentes, paises, dispositivos, secciones, preguntas, botones, activaciones, porContenido, activacionesPorContenido, prospeccion });
}
